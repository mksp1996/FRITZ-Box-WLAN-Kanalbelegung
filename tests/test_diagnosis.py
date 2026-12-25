"""Regression tests for the explainable diagnosis snapshot."""
import importlib
from pathlib import Path
import sys
import types
import unittest

package = types.ModuleType("wlan_diagnosis_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "custom_components/fritzbox_wlan_channels")]
sys.modules[package.__name__] = package
diagnose = importlib.import_module("wlan_diagnosis_test.diagnosis").diagnose_band
RouterMonitor = importlib.import_module("wlan_diagnosis_test.monitoring").RouterMonitor
MonitoringSettings = importlib.import_module("wlan_diagnosis_test.settings").MonitoringSettings


def channel(number=6, count=2, **overrides):
    return dict(value=number, envApCount=count, blocked=False, interference=False, dfs=False, channelwidth=20) | overrides


def band(current=6, tx=10, rx=20, channels=None):
    return {"usedChannel": current, "channels": channels if channels is not None else [channel(1, 3), channel()], "airtimedata": f"100,header,1,{tx}:{rx}"}


def snapshot(**overrides):
    return dict(airtime_warning="Unter Schwelle", airtime_observations=3, threshold_percent=80, tx_average=10, rx_average=20, recommended_channel=6) | overrides


class DiagnosisTests(unittest.TestCase):
    def test_green_requires_known_core_indicators(self):
        value = diagnose(band(), snapshot(), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Unauffällig")
        self.assertEqual(value["diagnosis_reasons"], [])
        self.assertEqual(value["diagnosis_missing"], [])
        self.assertIsNone(value["diagnosis_adjacent_weight"])  # optional, not invented

    def test_missing_and_unreported_data_not_green(self):
        value = diagnose({}, snapshot(), "6ghz")
        self.assertEqual(value["diagnosis_status"], "Nicht bewertbar")
        self.assertEqual(value["diagnosis_missing"], ["band"])
        value = diagnose(band(current=0), snapshot(), "24ghz")
        self.assertEqual(value["diagnosis_missing"], ["channel"])
        self.assertIsNone(value["diagnosis_channel"])
        self.assertIsNone(value["diagnosis_network_count"])
        value = diagnose(band(channels=[channel(count=None, blocked=None, interference=None)]), snapshot(airtime_warning=None), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Nicht bewertbar")
        self.assertEqual(set(value["diagnosis_missing"]), {"network_count", "blocked_flag", "interference_flag", "airtime"})

    def test_duplicate_active_rows_are_not_valid_counts_or_flags(self):
        result = diagnose(band(channels=[channel(count=9), channel(count=0)]), snapshot(), "24ghz")
        self.assertEqual(result["diagnosis_status"], "Nicht bewertbar")
        self.assertIsNone(result["diagnosis_network_count"])
        self.assertIn("blocked_flag", result["diagnosis_missing"])

    def test_density_threshold_not_physical_quality(self):
        self.assertEqual(diagnose(band(channels=[channel(count=9)]), snapshot(), "24ghz")["diagnosis_status"], "Unauffällig")
        value = diagnose(band(channels=[channel(count=10)]), snapshot(), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Beobachten")
        self.assertEqual(value["diagnosis_reasons"], ["dense_channel"])
        self.assertEqual(value["diagnosis_network_count"], 10)

    def test_known_flag_precedes_partial_data_and_density(self):
        value = diagnose(band(channels=[channel(count=12, blocked=True, interference=True)]), snapshot(airtime_warning=None), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Auffällig")
        self.assertEqual(set(value["diagnosis_reasons"]), {"dense_channel", "blocked_channel", "interference_reported"})
        self.assertIn("airtime", value["diagnosis_missing"])

    def test_early_warning_warmup_and_persistent_warning(self):
        value = diagnose(band(), snapshot(airtime_observations=1), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Nicht bewertbar")
        self.assertIn("airtime_warmup", value["diagnosis_missing"])
        value = diagnose(band(), snapshot(airtime_warning="Beobachtung", airtime_observations=1), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Beobachten")
        self.assertIn("airtime_observe", value["diagnosis_reasons"])
        value = diagnose(band(), snapshot(airtime_warning="Erhöht", threshold_percent=65, airtime_observations=1), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Auffällig")
        self.assertEqual(value["diagnosis_airtime_threshold"], 65)

    def test_high_rolling_average_cannot_turn_green_after_one_low_poll(self):
        value = diagnose(band(), snapshot(tx_average=80), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Beobachten")
        self.assertIn("airtime_window_high", value["diagnosis_reasons"])

    def test_overlap_only_for_supported_complete_20mhz_model(self):
        data = snapshot(overlap_model_ready=True, overlap_channels=[dict(channel=6, adjacent_weight=3.0)])
        value = diagnose(band(), data, "24ghz")
        self.assertEqual(value["diagnosis_status"], "Beobachten")
        self.assertEqual(value["diagnosis_adjacent_weight"], 3.0)
        self.assertIn("adjacent_reference", value["diagnosis_reasons"])
        for key, ready in (("5ghz", True), ("24ghz", False)):
            value = diagnose(band(), data | {"overlap_model_ready": ready}, key)
            self.assertIsNone(value["diagnosis_adjacent_weight"])
            self.assertNotIn("adjacent_reference", value["diagnosis_reasons"])

    def test_candidate_remains_review_only_with_unknown_flags(self):
        value = diagnose(band(), snapshot(recommended_channel=1, recommended_dfs=None, recommended_interference=None), "24ghz")
        self.assertEqual(value["diagnosis_status"], "Unauffällig")
        self.assertEqual(value["diagnosis_candidate"], 1)
        self.assertIsNone(value["diagnosis_candidate_interference"])
        self.assertIsNone(diagnose(band(), snapshot(), "24ghz")["diagnosis_candidate"])

    def test_monitor_diagnosis_tracks_actual_observations_resets_and_independent_bands(self):
        monitor = RouterMonitor(MonitoringSettings(warning_polls=3, window_polls=3))
        data = {"environment":{"data":{"24ghz":band(tx=90), "5ghz":band(tx=20)}}}
        result = monitor.update(data)
        self.assertEqual(result["24ghz"]["diagnosis_status"], "Beobachten")
        self.assertEqual(result["5ghz"]["diagnosis_status"], "Nicht bewertbar")
        for _ in range(2):
            result = monitor.update(data)
        self.assertEqual(result["24ghz"]["diagnosis_status"], "Auffällig")
        self.assertEqual(result["5ghz"]["diagnosis_status"], "Unauffällig")
        self.assertEqual(result["6ghz"]["diagnosis_missing"], ["band"])
        monitor.reset()
        self.assertEqual(monitor.update(data)["24ghz"]["diagnosis_status"], "Beobachten")

    def test_real_scan_reference_model_has_no_ssid_in_diagnosis(self):
        monitor = RouterMonitor(MonitoringSettings())
        scans = [dict(isEnvNet=True, bandId="24ghz", channel=5, channelWidth=20, ssid="private") for _ in range(4)]
        data = {"environment":{"data":{"24ghz":band(), "scanlist":scans}}}
        result = monitor.update(data)["24ghz"]
        self.assertEqual(result["diagnosis_adjacent_weight"], 3)
        self.assertIn("adjacent_reference", result["diagnosis_reasons"])
        self.assertNotIn("private", str({k:v for k,v in result.items() if k.startswith("diagnosis_")}))
        scans[0]["channelWidth"] = 40
        result = monitor.update(data)["24ghz"]
        self.assertIsNone(result["diagnosis_adjacent_weight"])
        self.assertNotIn("adjacent_reference", result["diagnosis_reasons"])


if __name__ == "__main__":
    unittest.main()
