"""Explainable WLAN findings from the monitoring snapshot, never a quality score."""
from .analysis import channel_entries, nonnegative_integer
from .data import _used_channel

# Heuristic review thresholds, not physical or regulatory limits.
DENSE_NETWORK_COUNT = 10
ADJACENT_WEIGHT_THRESHOLD = 3
MIN_AIRTIME_OBSERVATIONS = 3


def diagnose_band(band, snapshot, band_key):
    """Classify known indicators, expose missing checks, and keep evidence small.

    A green status requires the core checks (current channel, count, explicit
    channel flags, at least three valid airtime polls). The 20 MHz reference
    model is optional and is never applied to incompatible scan data.
    """
    reasons = []
    missing = []
    current = _used_channel(band)
    entry = channel_entries(band).get(current, {})
    count = nonnegative_integer(entry.get("envApCount"))
    blocked = entry.get("blocked") if type(entry.get("blocked")) is bool else None
    interference = entry.get("interference") if type(entry.get("interference")) is bool else None
    warning = snapshot.get("airtime_warning")
    observations = snapshot.get("airtime_observations", 0)
    threshold = snapshot.get("threshold_percent")
    recommendation = snapshot.get("recommended_channel")
    weight = None

    if not band:
        missing.append("band")
    elif current is None or not 1 <= current <= (14 if band_key == "24ghz" else 233):
        missing.append("channel")
        current = None
    else:
        if count is None:
            missing.append("network_count")
        elif count >= DENSE_NETWORK_COUNT:
            reasons.append("dense_channel")
        if blocked is None:
            missing.append("blocked_flag")
        elif blocked:
            reasons.append("blocked_channel")
        if interference is None:
            missing.append("interference_flag")
        elif interference:
            reasons.append("interference_reported")

        if warning == "Erhöht":
            reasons.append("airtime_high")
        elif warning == "Beobachtung":
            reasons.append("airtime_observe")
        elif warning == "Unter Schwelle" and observations >= MIN_AIRTIME_OBSERVATIONS:
            averages = (snapshot.get("tx_average"), snapshot.get("rx_average"))
            if type(threshold) in (int, float) and any(
                type(value) in (int, float) and threshold <= value <= 100 for value in averages
            ):
                reasons.append("airtime_window_high")
        if warning not in ("Unter Schwelle", "Beobachtung", "Erhöht"):
            missing.append("airtime")
        elif observations < MIN_AIRTIME_OBSERVATIONS:
            missing.append("airtime_warmup")

        if band_key == "24ghz" and snapshot.get("overlap_model_ready") is True:
            row = next(
                (r for r in snapshot.get("overlap_channels", []) if r["channel"] == current),
                None,
            )
            if row is not None:
                weight = row.get("adjacent_weight")
                if type(weight) in (int, float) and weight >= 0:
                    if weight >= ADJACENT_WEIGHT_THRESHOLD:
                        reasons.append("adjacent_reference")
                else:
                    weight = None

    if any(code in reasons for code in ("blocked_channel", "interference_reported", "airtime_high")):
        status = "Auffällig"
    elif reasons:
        status = "Beobachten"
    elif missing:
        status = "Nicht bewertbar"
    else:
        status = "Unauffällig"

    return {
        "diagnosis_status": status,
        "diagnosis_reasons": reasons,
        "diagnosis_missing": missing,
        "diagnosis_channel": current,
        "diagnosis_network_count": count if current is not None else None,
        "diagnosis_blocked": blocked if current is not None else None,
        "diagnosis_interference": interference if current is not None else None,
        "diagnosis_airtime_warning": warning if current is not None else None,
        "diagnosis_airtime_observations": observations if current is not None else 0,
        "diagnosis_airtime_threshold": threshold,
        "diagnosis_adjacent_weight": weight,
        "diagnosis_candidate": recommendation if current is not None and recommendation != current else None,
        "diagnosis_candidate_dfs": snapshot.get("recommended_dfs"),
        "diagnosis_candidate_interference": snapshot.get("recommended_interference"),
        "diagnosis_density_threshold": DENSE_NETWORK_COUNT,
        "diagnosis_overlap_threshold": ADJACENT_WEIGHT_THRESHOLD,
        "diagnosis_min_airtime_observations": MIN_AIRTIME_OBSERVATIONS,
    }
