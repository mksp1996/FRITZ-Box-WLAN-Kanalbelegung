"""Monitoring options and bounded defaults, independent of Home Assistant."""
from dataclasses import dataclass

# Each tuple defines the default, minimum and maximum for one integer option.
LIMITS = {
    "scan_interval": (60, 30, 600),
    "warning_threshold": (80, 1, 100),
    "warning_polls": (3, 1, 10),
    "window_polls": (10, 3, 30),
    "alert_confirm_polls": (2, 1, 10),
}
CONF_NOTIFY = "notify_high_airtime"
BOOLEAN_DEFAULTS = {
    CONF_NOTIFY: False,
    "notify_channel_flags": False,
    "emit_alert_events": False,
    "alerts_24ghz": True,
    "alerts_5ghz": True,
    "alerts_6ghz": True,
}


@dataclass(frozen=True)
class MonitoringSettings:
    scan_interval: int = 60
    warning_threshold: int = 80
    warning_polls: int = 3
    window_polls: int = 10
    notify_high_airtime: bool = False
    alert_confirm_polls: int = 2
    notify_channel_flags: bool = False
    emit_alert_events: bool = False
    alerts_24ghz: bool = True
    alerts_5ghz: bool = True
    alerts_6ghz: bool = True

    @classmethod
    def from_options(cls, options):
        values = {}
        for key, (default, low, high) in LIMITS.items():
            value = options.get(key, default)
            values[key] = value if type(value) is int and low <= value <= high else default
        for key, default in BOOLEAN_DEFAULTS.items():
            value = options.get(key, default)
            values[key] = value if type(value) is bool else default
        return cls(**values)
