"""Regression tests for staged alert transitions and local automation events."""
import importlib
from pathlib import Path
import sys
import types
import unittest

package = types.ModuleType("wlan_alert_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "custom_components/fritzbox_wlan_channels")]
sys.modules[package.__name__] = package
MonitoringSettings = importlib.import_module("wlan_alert_test.settings").MonitoringSettings
AlertManager = importlib.import_module("wlan_alert_test.alerts").AlertManager
NotificationManager = importlib.import_module("wlan_alert_test.notifications").NotificationManager
RouterMonitor = importlib.import_module("wlan_alert_test.monitoring").RouterMonitor


def snapshot(channel=6, blocked=False, interference=False, warning="Unter Schwelle", **extra):
    return dict(diagnosis_channel=channel, diagnosis_blocked=blocked,
                diagnosis_interference=interference, airtime_warning=warning) | extra


class AlertTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.events = []
        self.calls = []
        self.settings = MonitoringSettings(emit_alert_events=True, notify_channel_flags=True)
        self.manager = AlertManager(self.settings, "entry1", "Router")

    async def send(self, action, payload):
        self.calls.append((action, payload.copy()))
        return True

    async def poll(self, value=None, key="24ghz", manager=None):
        await (manager or self.manager).sync(
            {key: value} if value is not None else {}, self.send, self.events.append
        )

    def transitions(self):
        return [(e["kind"], e["phase"]) for e in self.events]

    async def test_confirmation_recovery_and_no_repeats(self):
        await self.poll(snapshot())
        self.calls.clear()
        await self.poll(snapshot(blocked=True))
        self.assertEqual(self.events, [])
        await self.poll(snapshot(blocked=True))
        await self.poll(snapshot(interference=True))
        self.assertEqual(self.transitions(), [("channel_flags", "started")])
        self.assertEqual([a for a, _ in self.calls], ["create"])
        await self.poll(snapshot())
        await self.poll(snapshot(interference=True))
        await self.poll(snapshot())
        self.assertEqual(len(self.events), 1)
        await self.poll(snapshot())
        self.assertEqual(self.transitions(), [("channel_flags", "started"), ("channel_flags", "resolved")])
        self.assertEqual([a for a, _ in self.calls], ["create", "dismiss"])
        self.assertEqual(self.calls[0][1]["notification_id"], self.calls[1][1]["notification_id"])

    async def test_unknown_does_not_clear_and_breaks_streak(self):
        await self.poll(snapshot(interference=True))
        await self.poll(snapshot(blocked=None, interference=False))
        await self.poll(snapshot(interference=True))
        self.assertEqual(self.events, [])
        await self.poll(snapshot(interference=True))
        await self.poll(snapshot())
        await self.poll(None)
        await self.poll(snapshot())
        self.assertEqual(self.transitions(), [("channel_flags", "started")])
        await self.poll(snapshot())
        self.assertEqual(self.transitions()[-1], ("channel_flags", "resolved"))

    async def test_airtime_warning_already_confirmed_and_recovery(self):
        await self.poll(snapshot(warning="Erhöht"))
        await self.poll(snapshot(warning="Erhöht"))
        await self.poll(snapshot(warning="Unter Schwelle"))
        await self.poll(snapshot(warning="Beobachtung"))
        await self.poll(snapshot(warning="Unter Schwelle"))
        self.assertEqual(self.transitions(), [("high_airtime", "started")])
        await self.poll(snapshot(warning="Unter Schwelle"))
        self.assertEqual(self.transitions()[-1], ("high_airtime", "resolved"))
        self.assertNotIn("create", [a for a, _ in self.calls])

    async def test_channel_data_only_after_seen_band_and_debounced(self):
        for _ in range(5):
            await self.poll()
        self.assertEqual(self.events, [])
        await self.poll(snapshot())
        await self.poll()
        await self.poll(snapshot())
        await self.poll()
        await self.poll()
        await self.poll()
        self.assertEqual(self.transitions(), [("channel_data", "unavailable")])
        self.assertIsNone(self.events[0]["channel"])
        await self.poll(snapshot())
        await self.poll(snapshot())
        self.assertEqual(self.transitions()[-1], ("channel_data", "restored"))
        self.assertTrue(all(e["frequency_band"] == "24ghz" for e in self.events))

    async def test_band_and_router_isolation_and_payload_allowlist(self):
        settings = MonitoringSettings(emit_alert_events=True, alert_confirm_polls=1, alerts_6ghz=False)
        manager = AlertManager(settings, "other", "Mesh")
        value = snapshot(blocked=True, password="secret", ssid="private", scanlist=["mac"])
        await self.poll(value, "6ghz", manager)
        self.assertEqual(self.events, [])
        await self.poll(value, "5ghz", manager)
        self.assertEqual(self.transitions(), [("channel_flags", "started")])
        self.assertEqual(self.events[0]["entry_id"], "other")
        self.assertEqual(self.events[0]["frequency_band"], "5ghz")
        self.assertNotIn("secret", str(self.events))
        self.assertNotIn("private", str(self.events))
        self.assertNotIn("scanlist", self.events[0])
        await self.poll(value, "5ghz")
        self.assertEqual(len(self.events), 1)

    async def test_new_features_disabled_by_default(self):
        manager = AlertManager(MonitoringSettings(), "entry2", "Router")
        for _ in range(5):
            await self.poll(snapshot(blocked=True, warning="Erhöht"), manager=manager)
        self.assertEqual(self.events, [])
        self.assertEqual([a for a, _ in self.calls], ["dismiss"] * 3)

    async def test_flags_notification_without_events_and_cleanup(self):
        manager = AlertManager(MonitoringSettings(notify_channel_flags=True, alert_confirm_polls=1), "entry2", "Router")
        await self.poll(snapshot(blocked=True), manager=manager)
        self.assertEqual(self.events, [])
        self.assertIn("create", [a for a, _ in self.calls])
        self.calls.clear()
        await manager.close(self.send)
        self.assertEqual([a for a, _ in self.calls], ["dismiss"])
        self.assertTrue(self.calls[0][1]["notification_id"].endswith("_channel_flags"))
        self.assertEqual(self.events, [])

    async def test_notification_retry_does_not_repeat_event(self):
        await self.poll(snapshot(interference=True))
        self.calls.clear()
        async def fail(action, payload):
            self.calls.append((action, payload))
            return False
        await self.manager.sync({"24ghz": snapshot(interference=True)}, fail, self.events.append)
        await self.poll(snapshot(interference=True))
        self.assertEqual(self.transitions(), [("channel_flags", "started")])
        self.assertEqual([a for a, _ in self.calls], ["create", "create"])

    async def test_existing_notification_respects_band_selection(self):
        manager = NotificationManager(MonitoringSettings(notify_high_airtime=True, alerts_5ghz=False), "legacy", "Router")
        await manager.sync({"5ghz": snapshot(warning="Erhöht"), "24ghz": snapshot(warning="Erhöht")}, self.send)
        creates = [p for a, p in self.calls if a == "create"]
        self.assertEqual(len(creates), 1)
        self.assertTrue(creates[0]["notification_id"].endswith("_24ghz_high_airtime"))

    async def test_real_monitor_data_events_and_recovery(self):
        router = RouterMonitor(self.settings)
        def data(tx, blocked=False):
            return {"environment": {"data": {"24ghz": {
                "usedChannel": 6, "channels": [
                    {"value": 6, "envApCount": 2, "blocked": blocked, "interference": False}
                ], "airtimedata": f"100,header,1,{tx}:10"
            }}}}
        for _ in range(3):
            await self.manager.sync(router.update(data(90, True)), self.send, self.events.append)
        self.assertEqual(self.transitions(), [("channel_flags", "started"), ("high_airtime", "started")])
        router.reset()
        for _ in range(2):
            await self.manager.sync({}, self.send, self.events.append)
        self.assertEqual(self.transitions()[-1], ("channel_data", "unavailable"))
        for _ in range(2):
            await self.manager.sync(router.update(data(10)), self.send, self.events.append)
        self.assertEqual(self.transitions()[-3:], [
            ("high_airtime", "resolved"), ("channel_flags", "resolved"), ("channel_data", "restored")
        ])


class AlertSettingsTests(unittest.TestCase):
    def test_strict_new_options_and_legacy_defaults(self):
        settings = MonitoringSettings.from_options({
            "alert_confirm_polls": 11, "notify_channel_flags": "true", "emit_alert_events": 1,
            "alerts_24ghz": False, "alerts_5ghz": "false", "notify_high_airtime": True,
        })
        self.assertEqual(settings.alert_confirm_polls, 2)
        self.assertFalse(settings.notify_channel_flags)
        self.assertFalse(settings.emit_alert_events)
        self.assertFalse(settings.alerts_24ghz)
        self.assertTrue(settings.alerts_5ghz)
        self.assertTrue(settings.alerts_6ghz)
        self.assertTrue(settings.notify_high_airtime)
        self.assertEqual(MonitoringSettings.from_options({"alert_confirm_polls": 10}).alert_confirm_polls, 10)
