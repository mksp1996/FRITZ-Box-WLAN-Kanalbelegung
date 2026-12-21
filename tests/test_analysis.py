"""Standalone regression tests; no Home Assistant install required."""
import importlib.util
from pathlib import Path
import unittest

PATH = Path(__file__).resolve().parents[1] / "custom_components/fritzbox_wlan_channels/analysis.py"
SPEC = importlib.util.spec_from_file_location("wlan_analysis", PATH)
analysis = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(analysis)


def channel(number, count, **overrides):
    return dict(value=number, envApCount=count, blocked=False, interference=False,
                dfs=False) | overrides


class ChannelAnalysisTests(unittest.TestCase):
    def test_prefers_fewer_networks_and_scores_current(self):
        result = analysis.analyze_channels({"channels": [
            channel(1, 5), channel("6", "0"), channel(11, 3)
        ]}, 1)
        self.assertEqual(result["recommended_channel"], 6)
        self.assertEqual(result["recommended_network_count"], 0)
        self.assertEqual(result["current_index"], 50)
        self.assertEqual(result["candidate_count"], 3)

    def test_current_wins_tie(self):
        result = analysis.analyze_channels({"channels": [channel(1, 1), channel(6, 1)]}, 6)
        self.assertEqual(result["recommended_channel"], 6)
        self.assertEqual(result["reason"], "current_preferred")

    def test_blocked_interfered_and_unknown_blocking_excluded(self):
        result = analysis.analyze_channels({"channels": [
            channel(36, 0, blocked=True), channel(40, 0, interference=True),
            channel(44, 0, blocked=None), channel(48, 4)
        ]}, 36)
        self.assertEqual(result["recommended_channel"], 48)
        self.assertEqual(result["candidate_count"], 1)

    def test_unknown_interference_ranked_after_known_clear(self):
        result = analysis.analyze_channels({"channels": [
            channel(36, 0, interference=None), channel(40, 3)
        ]}, 36)
        self.assertEqual(result["recommended_channel"], 40)

    def test_dfs_preference_and_disclosure(self):
        result = analysis.analyze_channels({"channels": [
            channel(52, 1, dfs=True), channel(36, 1)
        ]}, 44)
        self.assertEqual(result["recommended_channel"], 36)
        result = analysis.analyze_channels({"channels": [
            channel(52, 1, dfs=True)
        ]}, 52)
        self.assertIs(result["recommended_dfs"], True)
        result = analysis.analyze_channels({"channels": [
            channel(52, 1, dfs=None)
        ]}, 52)
        self.assertIsNone(result["recommended_dfs"])

    def test_invalid_and_duplicate_counts_not_treated_as_zero(self):
        result = analysis.analyze_channels({"channels": [
            None, channel(1, None), channel(2, True), channel(3, -1),
            channel(4, 1.5), channel(5, 0), channel(5, 2),
            channel(6, 10**400), channel(True, 0), channel(11, 9)
        ]}, 5)
        self.assertEqual(result["recommended_channel"], 11)
        self.assertIsNone(result["current_index"])
        self.assertEqual(result["candidate_count"], 1)

    def test_no_candidate_does_not_invent_one(self):
        result = analysis.analyze_channels({"channels": [channel(6, 0, blocked=True)]}, 6)
        self.assertIsNone(result["recommended_channel"])
        self.assertEqual(result["current_index"], 100)
        self.assertEqual(result["reason"], "no_candidate")

    def test_missing_data(self):
        for band in ({}, None, {"channels": "invalid"}, {"channels": []}):
            with self.subTest(band=band):
                result = analysis.analyze_channels(band, 1)
                self.assertIsNone(result["current_index"])
                self.assertIsNone(result["recommended_channel"])

    def test_unreported_current_channel(self):
        result = analysis.analyze_channels({"channels": [channel(149, 2)]}, 36)
        self.assertEqual(result["recommended_channel"], 149)
        self.assertIsNone(result["current_index"])


class AirtimeWarningTests(unittest.TestCase):
    def test_threshold_uses_individual_curves(self):
        self.assertFalse(analysis.airtime_warning([{"tx_percent": 65, "rx_percent": 65}]))
        self.assertTrue(analysis.airtime_warning([{"tx_percent": 80, "rx_percent": 0}]))
        self.assertTrue(analysis.airtime_warning([{"tx_percent": 0, "rx_percent": 99}]))

    def test_missing_and_invalid_samples(self):
        for samples in ([], [{}], [{"tx_percent": True, "rx_percent": 10}],
                        [{"tx_percent": 101, "rx_percent": 10}],
                        [{"tx_percent": float("nan"), "rx_percent": 10}]):
            self.assertIsNone(analysis.airtime_warning(samples))


if __name__ == "__main__":
    unittest.main()
