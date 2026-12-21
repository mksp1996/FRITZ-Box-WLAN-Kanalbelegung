"""Conservative normalization and a 2.4 GHz reference overlap model.

FRITZ!OS's internal field names are undocumented. Only explicitly compatible
values are accepted; a missing field never becomes a zero measurement.
"""
from __future__ import annotations

import re
from .analysis import channel_entries, nonnegative_integer
from .data import BANDS, _band_data, _channel_width, _raw_scanlist, _used_channel

BAND_KEYS = {key for key, _ in BANDS}
# Candidate aliases, not a guarantee of any specific firmware's payload.
SSID_FIELDS = ("ssid", "SSID", "networkName")
CHANNEL_FIELDS = ("channel", "primaryChannel", "channelNumber", "chan")
WIDTH_FIELDS = ("channelwidth", "channelWidth", "bandwidth", "width_mhz")
DBM_FIELDS = ("rssi", "RSSI", "signalDbm", "signal_dbm", "rssiDbm", "signalStrength")
PERCENT_FIELDS = ("signalPercent", "signalStrengthPercent", "rssiPercent")


def _matching_value(record, fields, parser):
    """Return a value only when all recognized, valid aliases agree."""
    values = {value for key in fields if (value := parser(record.get(key))) is not None}
    return next(iter(values)) if len(values) == 1 else None


def _ssid(value):
    # Preserve SSID whitespace and hidden names; bound pathological firmware data.
    return value[:256] if isinstance(value, str) else None


def _channel(value):
    value = nonnegative_integer(value)
    return value if value is not None and 1 <= value <= 233 else None


def _width(value):
    if isinstance(value, str):
        value = re.sub(r"\s*mhz\s*$", "", value.strip(), flags=re.IGNORECASE)
    value = nonnegative_integer(value)
    return value if value in (20, 40, 80, 160, 320) else None


def _dbm(value):
    # Positive RSSI can use a vendor-specific scale; do not convert it to dBm.
    if isinstance(value, str):
        match = re.fullmatch(r"\s*(-\d+(?:\.\d+)?)\s*(?:dBm)?\s*", value, re.IGNORECASE)
        if not match:
            return None
        value = float(match.group(1))
    if type(value) not in (int, float) or not -120 <= value < 0:
        return None
    return round(value, 1)


def _percent(value):
    if isinstance(value, str):
        match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*%?\s*", value)
        if not match:
            return None
        value = float(match.group(1))
    if type(value) not in (int, float) or not 0 <= value <= 100:
        return None
    return round(value, 1)


def normalize_network(record, band_key):
    channel = _matching_value(record, CHANNEL_FIELDS, _channel)
    if band_key == "24ghz" and channel is not None and channel > 14:
        channel = None
    return {
        "ssid": _matching_value(record, SSID_FIELDS, _ssid),
        "reported_name": _ssid(record.get("name")) if not any(key in record for key in SSID_FIELDS) else None,
        "channel": channel,
        "width_mhz": _matching_value(record, WIDTH_FIELDS, _width),
        "signal_dbm": _matching_value(record, DBM_FIELDS, _dbm),
        "signal_percent": _matching_value(record, PERCENT_FIELDS, _percent),
    }


def reference_overlap(networks, channels):
    """Idealized 20 MHz intervals on the 5 MHz-spaced 2.4 GHz channels 1–13.

    The adjacent score sums only fractional overlaps of *other* primary
    channels. It ignores co-channel counts, actual bonded widths, signal
    levels and throughput. Channel 14 is intentionally outside this model.
    """
    counts = [0] * 14
    for network in networks:
        channel = network["channel"]
        if channel is not None and 1 <= channel <= 13:
            counts[channel] += 1
    results = []
    for channel in sorted(set(channels) & set(range(1, 14))):
        adjacent = [other for other in range(1, 14) if 0 < abs(channel - other) < 4]
        results.append({
            "channel": channel,
            "same_channel": counts[channel],
            "adjacent_networks": sum(counts[other] for other in adjacent),
            "adjacent_weight": sum(counts[other] * (4 - abs(channel - other)) / 4 for other in adjacent),
        })
    return results


def scan_band(data, band_key):
    """Return the scan snapshot without MAC addresses or other raw fields."""
    band = _band_data(data, band_key)
    raw = _raw_scanlist(data)
    result = {
        "scan_count": None,
        "scan_networks": [],
        "scan_channel_count": 0,
        "scan_dbm_count": 0,
        "scan_percent_count": 0,
        "strongest_signal_dbm": None,
        "scan_complete": False,
        "overlap_channels": [],
        "overlap_model_ready": False,
        "overlap_known_count": 0,
        "scan_current_channel": _used_channel(band),
    }
    if raw is None or not band:
        return result

    complete = True
    networks = []
    for entry in raw:
        if not isinstance(entry, dict):
            complete = False
            continue
        band_id = entry.get("bandId")
        flag = entry.get("isEnvNet")
        if flag is False:
            continue
        if not isinstance(band_id, str) or band_id not in BAND_KEYS:
            complete = False
            continue
        if band_id != band_key:
            continue
        if flag is not True:
            complete = False
            continue
        networks.append(normalize_network(entry, band_key))

    dbm_values = [n["signal_dbm"] for n in networks if n["signal_dbm"] is not None]
    known_channels = sum(n["channel"] is not None for n in networks)
    result.update(
        scan_count=len(networks) if networks or complete else None,
        scan_networks=networks,
        scan_channel_count=known_channels,
        scan_dbm_count=len(dbm_values),
        scan_percent_count=sum(n["signal_percent"] is not None for n in networks),
        strongest_signal_dbm=max(dbm_values) if dbm_values else None,
        scan_complete=complete and known_channels == len(networks),
    )
    if band_key == "24ghz":
        known = sum(n["channel"] is not None and 1 <= n["channel"] <= 13 for n in networks)
        result["overlap_known_count"] = known
        # A partial model may be shown, but never treated as complete ranking evidence.
        if known or (not networks and complete):
            result["overlap_channels"] = reference_overlap(networks, channel_entries(band))
        result["overlap_model_ready"] = (
            complete and known == len(networks) and _used_channel(band) in range(1, 14)
            and _channel_width(band) == 20
            and all(n["width_mhz"] == 20 for n in networks)
        )
    return result
