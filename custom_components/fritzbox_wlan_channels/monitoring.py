"""Bounded in-memory monitoring, advanced exactly once per successful poll."""
from collections import deque
from statistics import mean

from .analysis import analyze_channels, airtime_warning, eligible_channels
from .data import BANDS, _airtime_samples, _band_data, _used_channel
from .environment import scan_band
from .diagnosis import diagnose_band


class BandMonitor:
    def __init__(self, settings):
        self.settings = settings
        self.reset()

    def reset(self):
        self.current_channel = None
        self.channel_counts = {}
        self.overlap_history = {}
        self.airtime = deque(maxlen=self.settings.window_polls)
        self.high_polls = 0

    def update(self, band, scan=None):
        current = _used_channel(band)
        if current != self.current_channel:
            self.reset()
            self.current_channel = current

        eligible = eligible_channels(band)
        # A missing or newly blocked channel loses its previous observations.
        for channel in self.channel_counts.keys() - eligible.keys():
            del self.channel_counts[channel]
        for channel, entry in eligible.items():
            history = self.channel_counts.setdefault(
                channel, deque(maxlen=self.settings.window_polls)
            )
            history.append(int(entry["envApCount"]))
        means = {
            channel: mean(counts) for channel, counts in self.channel_counts.items()
            if len(counts) >= 3
        }
        # Only comparable, complete 20 MHz scan lists can affect a tie.
        weights = {
            row["channel"]: row["adjacent_weight"]
            for row in (scan or {}).get("overlap_channels", [])
        }
        if not (scan and scan["overlap_model_ready"] and eligible.keys() <= weights.keys()):
            self.overlap_history.clear()
        else:
            for channel in self.overlap_history.keys() - eligible.keys():
                del self.overlap_history[channel]
            for channel in eligible:
                history = self.overlap_history.setdefault(
                    channel, deque(maxlen=self.settings.window_polls)
                )
                history.append(weights[channel])
        overlap_means = {
            channel: mean(values) for channel, values in self.overlap_history.items()
            if len(values) >= 3
        }
        analysis = analyze_channels(band, current, means, overlap_means)
        if scan is not None:
            analysis.update(scan)
        recommendation = analysis["recommended_channel"]
        analysis["recommended_observations"] = (
            len(self.channel_counts[recommendation]) if recommendation is not None else 0
        )
        analysis["window_polls"] = self.settings.window_polls
        analysis["min_recommendation_polls"] = 3

        samples = _airtime_samples(band)
        high = airtime_warning(samples, self.settings.warning_threshold)
        # Without a known channel, don't mix potentially unrelated observations.
        if current is None or high is None:
            self.airtime.clear()
            self.high_polls = 0
            status = None
        else:
            sample = samples[-1]
            self.airtime.append((sample["tx_percent"], sample["rx_percent"]))
            self.high_polls = min(self.high_polls + 1, self.settings.warning_polls) if high else 0
            status = (
                "Erhöht" if self.high_polls >= self.settings.warning_polls
                else "Beobachtung" if high else "Unter Schwelle"
            )

        analysis.update(
            airtime_warning=status,
            threshold_percent=self.settings.warning_threshold,
            warning_polls=self.settings.warning_polls,
            consecutive_high_polls=self.high_polls,
            scan_interval=self.settings.scan_interval,
            airtime_observations=len(self.airtime),
            tx_average=round(mean(x[0] for x in self.airtime), 1) if self.airtime else None,
            rx_average=round(mean(x[1] for x in self.airtime), 1) if self.airtime else None,
            tx_peak=round(max(x[0] for x in self.airtime), 1) if self.airtime else None,
            rx_peak=round(max(x[1] for x in self.airtime), 1) if self.airtime else None,
        )
        return analysis


class RouterMonitor:
    """One independent history per integration entry and frequency band."""

    def __init__(self, settings):
        self.bands = {key: BandMonitor(settings) for key, _ in BANDS}

    def reset(self):
        for monitor in self.bands.values():
            monitor.reset()

    def update(self, data):
        result = {}
        for key, monitor in self.bands.items():
            band = _band_data(data, key)
            snapshot = monitor.update(band, scan_band(data, key))
            snapshot.update(diagnose_band(band, snapshot, key))
            result[key] = snapshot
        return result
