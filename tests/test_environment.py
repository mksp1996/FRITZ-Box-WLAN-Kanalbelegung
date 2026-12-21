"""Synthetic FRITZ!OS variants for scan normalization and overlap ranking."""
import importlib
from pathlib import Path
import sys
import types
import unittest

package = types.ModuleType("wlan_env_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "custom_components/fritzbox_wlan_channels")]
sys.modules[package.__name__] = package
env = importlib.import_module("wlan_env_test.environment")
RouterMonitor = importlib.import_module("wlan_env_test.monitoring").RouterMonitor
Settings = importlib.import_module("wlan_env_test.settings").MonitoringSettings


def record(**updates):
    return {"isEnvNet": True, "bandId": "24ghz", "ssid": "Test WLAN", "channel": "2",
            "rssi": "-65 dBm", "channelwidth": "20 MHz", "mac": "00:00:00:00:00:01"} | updates


def channel(number, count=2, **updates):
    return {"value": number, "envApCount": count, "blocked": False,
            "dfs": False, "interference": False, "channelwidth": 20} | updates


def payload(scanlist, *, width=20, nested=True, channels=None):
    band = {"usedChannel": 1, "channels": channels or [channel(1, channelwidth=width), channel(6)]}
    data = {"24ghz": band, "5ghz": {"usedChannel": 36, "channels": [channel(36)]}}
    if nested:
        data["scanlist"] = scanlist
        return {"environment": {"data": data}}
    return {"environment": {"data": data, "scanlist": scanlist}}


class NormalizationTests(unittest.TestCase):
    def test_valid_aliases_and_no_mac_in_normalized_output(self):
        for nested in (True, False):
            with self.subTest(nested=nested):
                r = env.scan_band(payload([record(), record(ssid="Other", bandId="5ghz", channel=36),
                                           record(isEnvNet=False, ssid="Own")], nested=nested), "24ghz")
                self.assertEqual(r["scan_count"], 1)
                self.assertEqual(r["strongest_signal_dbm"], -65)
                self.assertTrue(r["scan_complete"])
                self.assertTrue(r["overlap_model_ready"])
                self.assertEqual(r["scan_networks"][0]["ssid"], "Test WLAN")
                self.assertNotIn("mac", r["scan_networks"][0])
                self.assertNotIn("00:00:00:00:00:01", repr(r))

    def test_missing_empty_and_malformed_distinguished(self):
        self.assertIsNone(env.scan_band(payload(None), "24ghz")["scan_count"])
        self.assertEqual(env.scan_band(payload([]), "24ghz")["scan_count"], 0)
        self.assertIsNone(env.scan_band(payload([None, {}]), "24ghz")["scan_count"])
        self.assertIsNone(env.scan_band(payload([]), "6ghz")["scan_count"])
        r = env.scan_band(payload([record(), {}]), "24ghz")
        self.assertEqual(r["scan_count"], 1)
        self.assertFalse(r["scan_complete"])
        self.assertFalse(r["overlap_model_ready"])

    def test_ambiguous_values_and_signal_scales(self):
        n = env.normalize_network(record(ssid="", channel=True, rssi=75, signalPercent="87%", channelwidth="20/40"), "24ghz")
        self.assertEqual(n["ssid"], "")
        self.assertIsNone(n["channel"])
        self.assertIsNone(n["signal_dbm"])
        self.assertEqual(n["signal_percent"], 87)
        self.assertIsNone(n["width_mhz"])
        n = env.normalize_network(record(channel=1, primaryChannel=6, rssi=-50, signalDbm=-40), "24ghz")
        self.assertIsNone(n["channel"])
        self.assertIsNone(n["signal_dbm"])
        n = env.normalize_network({"name":"reported", "rssi":float("nan"),"signalPercent":True}, "24ghz")
        self.assertIsNone(n["ssid"])
        self.assertEqual(n["reported_name"], "reported")
        self.assertIsNone(n["signal_dbm"])
        self.assertIsNone(n["signal_percent"])

    def test_signal_percent_not_compared_as_dbm(self):
        r = env.scan_band(payload([record(rssi=60, signalPercent=90), record(rssi=-75), record(rssi="-53.5")]), "24ghz")
        self.assertEqual(r["scan_dbm_count"], 2)
        self.assertEqual(r["scan_percent_count"], 1)
        self.assertEqual(r["strongest_signal_dbm"], -53.5)

    def test_overlap_reference_and_partial_width(self):
        r = env.scan_band(payload([record(channel=1), record(channel=2), record(channel=4), record(channel=5), record(channel=14)]), "24ghz")
        row = next(row for row in r["overlap_channels"] if row["channel"] == 1)
        self.assertEqual(row["same_channel"], 1)
        self.assertEqual(row["adjacent_networks"], 2)
        self.assertEqual(row["adjacent_weight"], 1.0)
        self.assertFalse(r["overlap_model_ready"])
        self.assertEqual(r["overlap_known_count"], 4)
        self.assertFalse(env.scan_band(payload([record(channelwidth=40)]), "24ghz")["overlap_model_ready"])
        self.assertFalse(env.scan_band(payload([record()],width=40), "24ghz")["overlap_model_ready"])
        self.assertFalse(env.scan_band(payload([record(channelwidth=None)]), "24ghz")["overlap_model_ready"])
        self.assertEqual(env.scan_band(payload([record(bandId="5ghz",channel=36)]), "5ghz")["overlap_channels"], [])

    def test_unknown_channel_is_not_zero_overlap_evidence(self):
        r = env.scan_band(payload([record(channel="unknown")]), "24ghz")
        self.assertEqual(r["scan_count"], 1)
        self.assertEqual(r["scan_channel_count"], 0)
        self.assertEqual(r["overlap_channels"], [])
        self.assertFalse(r["overlap_model_ready"])


class RankingTests(unittest.TestCase):
    def test_tie_break_only_after_three_complete_scans(self):
        router = RouterMonitor(Settings(window_polls=3))
        data = payload([record()])
        for _ in range(2):
            r = router.update(data)["24ghz"]
            self.assertIsNone(r["recommended_channel"])
            self.assertFalse(r["overlap_considered"])
        r = router.update(data)["24ghz"]
        self.assertEqual(r["recommended_channel"], 6)
        self.assertTrue(r["overlap_considered"])
        self.assertEqual(r["recommended_adjacent_weight"], 0)
        # Missing width drops the overlap evidence immediately.
        r = router.update(payload([record(channelwidth=None)]))["24ghz"]
        self.assertEqual(r["recommended_channel"], 1)
        self.assertFalse(r["overlap_considered"])
        for _ in range(2):
            r = router.update(data)["24ghz"]
            self.assertFalse(r["overlap_considered"])
        self.assertTrue(router.update(data)["24ghz"]["overlap_considered"])

    def test_net_count_and_blocking_still_take_precedence(self):
        router = RouterMonitor(Settings(window_polls=3))
        data = payload([record()], channels=[channel(1, 1), channel(6, 8)])
        for _ in range(3):
            r = router.update(data)["24ghz"]
        self.assertEqual(r["recommended_channel"], 1)
        self.assertTrue(r["overlap_considered"])
        r = router.update(payload([record()],channels=[channel(1, 1, blocked=True), channel(6, 8)]))["24ghz"]
        self.assertEqual(r["recommended_channel"], 6)

    def test_independent_router_scan_lists(self):
        a,b = RouterMonitor(Settings()),RouterMonitor(Settings())
        for _ in range(3):
            x = a.update(payload([record(channel=2)]))["24ghz"]
            y = b.update(payload([record(channel=7)]))["24ghz"]
        self.assertEqual(x["recommended_channel"], 6)
        self.assertEqual(y["recommended_channel"], 1)
        self.assertEqual(a.update(payload(None))["24ghz"]["scan_count"], None)
        self.assertEqual(b.update(payload([record(channel=7)]))["24ghz"]["scan_count"], 1)
