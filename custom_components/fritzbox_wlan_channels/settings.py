"""Monitoring options and bounded defaults, independent of Home Assistant."""
from dataclasses import dataclass

# Each tuple defines the default, minimum and maximum for one integer option.
LIMITS = {
    "scan_interval": (60, 30, 600),
    "warning_threshold": (80, 1, 100),
    "warning_polls": (3, 1, 10),
    "window_polls": (10, 3, 30),
}
CONF_NOTIFY = "notify_high_airtime"


@dataclass(frozen=True)
class MonitoringSettings:
    scan_interval: int = 60
    warning_threshold: int = 80
    warning_polls: int = 3
    window_polls: int = 10
    notify_high_airtime: bool = False

    @classmethod
    def from_options(cls, options):
        values = {}
        for key, (default, low, high) in LIMITS.items():
            value = options.get(key, default)
            values[key] = value if type(value) is int and low <= value <= high else default
        values[CONF_NOTIFY] = options.get(CONF_NOTIFY) is True
        return cls(**values)
