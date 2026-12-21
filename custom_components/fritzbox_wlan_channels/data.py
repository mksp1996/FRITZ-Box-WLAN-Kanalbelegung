"""Helpers for variant FRITZ!OS data formats."""
from __future__ import annotations

from .analysis import nonnegative_integer

BANDS = (
    ("24ghz", "2,4 GHz"),
    ("5ghz", "5 GHz"),
    ("6ghz", "6 GHz"),
)


def _environment_root(data: dict) -> dict:
    if not isinstance(data, dict):
        return {}
    env = data.get("environment", {})
    return env if isinstance(env, dict) else {}


def _environment(data: dict) -> dict:
    """Return the inner environment.data object where band data usually lives."""
    env = _environment_root(data)
    nested = env.get("data")
    return nested if isinstance(nested, dict) else env


def _band_data(data: dict, band_key: str) -> dict:
    value = _environment(data).get(band_key, {})
    return value if isinstance(value, dict) else {}


def _raw_scanlist(data: dict):
    """Distinguish a missing/invalid scan list from an explicitly empty one."""
    root = _environment_root(data)
    entries = _environment(data).get("scanlist")
    if not isinstance(entries, list):
        entries = root.get("scanlist")
    return entries if isinstance(entries, list) else None


def _scanlist(data: dict) -> list[dict]:
    """AVM firmware variants put scanlist beside or inside environment.data."""
    return [item for item in (_raw_scanlist(data) or []) if isinstance(item, dict)]


def _foreign_networks(data: dict, band_key: str) -> list[dict]:
    return [
        item for item in _scanlist(data)
        if item.get("isEnvNet") is True and item.get("bandId") == band_key
    ]



def _airtime_samples(band: dict) -> list[dict]:
    """Decode AVM's airtimedata series into the two percentage curves.

    The currently supported FRITZ!OS format has a comma-separated header
    followed by ``tx:rx`` samples. The series are provisionally interpreted
    as transmit and receive values; the undocumented semantics may vary.
    """
    raw = band.get("airtimedata")
    if not isinstance(raw, str) or not raw.strip():
        return []
    parts = raw.strip().split(",")
    if len(parts) < 4:
        return []
    try:
        timestamp = int(parts[0])
    except (TypeError, ValueError):
        timestamp = None
    try:
        interval = int(parts[2])
    except (TypeError, ValueError):
        interval = None
    samples = []
    for index, token in enumerate(parts[3:]):
        pair = token.strip().split(":", 1)
        if len(pair) != 2:
            continue
        try:
            tx, rx = (float(pair[0]), float(pair[1]))
        except (TypeError, ValueError):
            continue
        # Reject malformed firmware values instead of displaying invented data.
        if not (0 <= tx <= 100 and 0 <= rx <= 100):
            continue
        samples.append({
            "index": index,
            "tx_percent": tx,
            "rx_percent": rx,
            "total_percent": min(100.0, tx + rx),
        })
    if timestamp is not None and samples:
        for sample in samples:
            sample["timestamp"] = timestamp + sample["index"] * (interval or 1)
    return samples


def _channel_entries(data: dict, band_key: str) -> list[dict]:
    channels = _band_data(data, band_key).get("channels", [])
    return [item for item in channels if isinstance(item, dict)] if isinstance(channels, list) else []


def _channel_numbers(data: dict, band_key: str) -> set[int]:
    """Return unique, valid channel numbers currently reported by AVM."""
    numbers = set()
    for channel in _channel_entries(data, band_key):
        try:
            number = int(channel.get("value"))
        except (TypeError, ValueError):
            continue
        if number > 0:
            numbers.add(number)
    return numbers


def _used_channel(band: dict):
    for field in ("usedChannel", "currentChannel"):
        value = nonnegative_integer(band.get(field))
        if value:
            return value
    return None


def _channel_width(band: dict):
    """Get width from the channel entry matching the active/used channel."""
    used = _used_channel(band)
    channels = band.get("channels", [])
    if not isinstance(channels, list):
        return None
    candidates = [c for c in channels if isinstance(c, dict)]
    match = next((c for c in candidates if c.get("usedChannel") is True), None)
    if match is None and used is not None:
        match = next((c for c in candidates if str(c.get("value")) == str(used)), None)
    if match is None:
        match = next((c for c in candidates if c.get("active") is True), None)
    if not match:
        return None
    raw = match.get("channelwidth")
    try:
        return int(str(raw).replace("MHz", "").strip())
    except (TypeError, ValueError):
        return None


