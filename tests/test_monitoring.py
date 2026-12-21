"""Regression tests for options, bounded windows and persistent warning episodes."""
import importlib
from pathlib import Path
import sys
import types
import unittest

# Load the actual modules as a package without executing HA-dependent __init__.
package = types.ModuleType("wlan_monitor_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "custom_components/fritzbox_wlan_channels")]
sys.modules[package.__name__] = package
MonitoringSettings = importlib.import_module("wlan_monitor_test.settings").MonitoringSettings
monitoring = importlib.import_module("wlan_monitor_test.monitoring")


def channel(number, count, **overrides):
    return dict(value=number, envApCount=count, blocked=False, interference=False, dfs=False) | overrides


def band(current=6, tx=10, rx=20, channels=None):
    return {
        "usedChannel": current,
        "channels": channels if channels is not None else [channel(1, 5), channel(6, 2)],
        "airtimedata": f"100,header,1,{tx}:{rx}",
    }


class SettingsTests(unittest.TestCase):
    def test_defaults_and_invalid_options(self):
        self.assertEqual(MonitoringSettings.from_options({}), MonitoringSettings())
        self.assertEqual(MonitoringSettings.from_options({
            "scan_interval": 0, "warning_threshold": True, "warning_polls": 12,
            "window_polls": 3.5, "notify_high_airtime": "true",
        }), MonitoringSettings())

    def test_bounds_and_opt_in(self):
        s = MonitoringSettings.from_options({
            "scan_interval": 600, "warning_threshold": 1,
            "warning_polls": 10, "window_polls": 30, "notify_high_airtime": True,
        })
        self.assertEqual((s.scan_interval, s.warning_threshold, s.warning_polls, s.window_polls), (600, 1, 10, 30))
        self.assertTrue(s.notify_high_airtime)


class MonitoringTests(unittest.TestCase):
    def setUp(self):
        self.m = monitoring.BandMonitor(MonitoringSettings(window_polls=3, warning_threshold=70))

    def test_persistent_warning_exactly_on_configured_poll(self):
        self.assertEqual(self.m.update(band(tx=70))["airtime_warning"], "Beobachtung")
        self.assertEqual(self.m.update(band(rx=90))["consecutive_high_polls"], 2)
        self.assertEqual(self.m.update(band(tx=90))["airtime_warning"], "Erhöht")
        self.assertEqual(self.m.update(band(tx=90))["consecutive_high_polls"], 3)
        self.assertEqual(self.m.update(band(tx=69, rx=69))["airtime_warning"], "Unter Schwelle")
        self.assertEqual(self.m.update(band(tx=90))["airtime_warning"], "Beobachtung")

    def test_single_poll_warning_option(self):
        m = monitoring.BandMonitor(MonitoringSettings(warning_polls=1, warning_threshold=90))
        self.assertEqual(m.update(band(tx=90))["airtime_warning"], "Erhöht")

    def test_window_average_and_peak_roll_forward(self):
        for tx, rx in [(100, 0), (20, 40), (30, 50)]:
            result = self.m.update(band(tx=tx, rx=rx))
        self.assertEqual((result["tx_average"], result["tx_peak"]), (50, 100))
        result = self.m.update(band(tx=40, rx=60))
        self.assertEqual((result["tx_average"], result["tx_peak"]), (30, 40))
        self.assertEqual((result["rx_average"], result["rx_peak"]), (50, 60))
        self.assertEqual(result["airtime_observations"], 3)

    def test_recommendation_warmup_and_smoothing(self):
        for _ in range(2):
            r = self.m.update(band(channels=[channel(1, 3), channel(6, 2)]))
            self.assertEqual(r["reason"], "warming_up")
            self.assertIsNone(r["recommended_channel"])
        r = self.m.update(band(channels=[channel(1, 0), channel(6, 3)]))
        # Latest count would prefer 1, mean is the relevant new comparison.
        self.assertEqual(r["recommended_channel"], 1)
        self.assertEqual(r["recommended_mean_network_count"], 2)
        self.m.reset()
        for _ in range(2):
            self.m.update(band(channels=[channel(1, 10), channel(6, 2)]))
        r = self.m.update(band(channels=[channel(1, 0), channel(6, 3)]))
        self.assertEqual(r["recommended_channel"], 6)
        self.assertEqual(r["recommended_observations"], 3)

    def test_blocked_or_missing_candidate_is_removed_immediately(self):
        for _ in range(3):
            r = self.m.update(band(channels=[channel(1, 0), channel(6, 5)]))
        self.assertEqual(r["recommended_channel"], 1)
        r = self.m.update(band(channels=[channel(1, 0, blocked=True), channel(6, 5)]))
        self.assertEqual(r["recommended_channel"], 6)
        for _ in range(2):
            r = self.m.update(band(channels=[channel(1, 0), channel(6, 5)]))
            self.assertEqual(r["recommended_channel"], 6)
        r = self.m.update(band(channels=[channel(1, 0), channel(6, 5)]))
        self.assertEqual(r["recommended_channel"], 1)

    def test_unknown_data_and_channel_change_reset_windows(self):
        for _ in range(2):
            self.m.update(band(tx=90))
        r = self.m.update(band(tx="invalid"))
        self.assertIsNone(r["airtime_warning"])
        self.assertIsNone(r["tx_average"])
        self.assertEqual(self.m.update(band(tx=90))["consecutive_high_polls"], 1)
        r = self.m.update(band(current=1, tx=90))
        self.assertEqual(r["consecutive_high_polls"], 1)
        self.assertEqual(r["airtime_observations"], 1)
        self.assertIsNone(r["recommended_channel"])
        r = self.m.update({})
        self.assertIsNone(r["tx_peak"])
        self.assertIsNone(r["recommended_channel"])

    def test_router_and_band_isolation(self):
        router = monitoring.RouterMonitor(MonitoringSettings())
        another = monitoring.RouterMonitor(MonitoringSettings())
        data = {"environment": {"data": {"24ghz": band(tx=90), "5ghz": band(tx=20)}}}
        for _ in range(3):
            r = router.update(data)
        self.assertEqual(r["24ghz"]["airtime_warning"], "Erhöht")
        self.assertEqual(r["5ghz"]["airtime_warning"], "Unter Schwelle")
        self.assertIsNone(r["6ghz"]["airtime_warning"])
        self.assertEqual(another.update(data)["24ghz"]["airtime_warning"], "Beobachtung")
        router.reset()
        self.assertEqual(router.update(data)["24ghz"]["consecutive_high_polls"], 1)


NotificationManager = importlib.import_module("wlan_monitor_test.notifications").NotificationManager


class NotificationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls = []
        self.s = MonitoringSettings(notify_high_airtime=True)
        self.n = NotificationManager(self.s, "entry1", "Router")

    async def send(self, action, payload):
        self.calls.append((action, payload.copy()))
        return True

    async def test_one_notification_per_episode_and_cleanup(self):
        await self.n.sync({}, self.send)
        self.assertEqual(len(self.calls), 3)
        self.assertTrue(all(action == "dismiss" for action, _ in self.calls))
        self.calls.clear()
        await self.n.sync({"24ghz": {"airtime_warning": "Beobachtung"}}, self.send)
        self.assertEqual(self.calls, [])
        active = {"24ghz": {"airtime_warning": "Erhöht"}}
        await self.n.sync(active, self.send)
        await self.n.sync(active, self.send)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][0], "create")
        notification_id = self.calls[0][1]["notification_id"]
        await self.n.sync({}, self.send)
        self.assertEqual(self.calls[1], ("dismiss", {"notification_id": notification_id}))
        await self.n.sync(active, self.send)
        self.assertEqual(self.calls[2][0], "create")

    async def test_disabled_notifications_and_retry(self):
        disabled = NotificationManager(MonitoringSettings(), "entry2", "Router")
        active = {"5ghz": {"airtime_warning": "Erhöht"}}
        await disabled.sync(active, self.send)
        self.assertTrue(all(action == "dismiss" for action, _ in self.calls))
        await self.n.sync({}, self.send)
        self.calls.clear()

        async def fail(action, payload):
            self.calls.append((action, payload))
            return False

        await self.n.sync(active, fail)
        await self.n.sync(active, self.send)
        self.assertEqual([action for action, _ in self.calls], ["create", "create"])
        self.assertEqual(self.calls[0][1]["notification_id"], self.calls[1][1]["notification_id"])
        self.assertIn("entry1_5ghz", self.calls[1][1]["notification_id"])
