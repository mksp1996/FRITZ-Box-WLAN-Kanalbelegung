"""Conservative, read-only analysis of the AVM channel overview."""

from __future__ import annotations

AIRTIME_WARNING_THRESHOLD = 80
INDEX_SCALE = 5


def nonnegative_integer(value):
    """Accept nonnegative 32-bit integer fields/strings, not bools or fractions."""
    if type(value) is int:
        return value if 0 <= value <= 2**31 - 1 else None
    if isinstance(value, str) and value.strip().isascii() and value.strip().isdigit():
        try:
            return nonnegative_integer(int(value))
        except ValueError:
            return None
    return None


def channel_entries(band):
    """Return unique, valid channel entries; discard duplicate numbers."""
    channels = band.get("channels") if isinstance(band, dict) else None
    if not isinstance(channels, list):
        return {}
    entries = {}
    duplicates = set()
    for entry in channels:
        if not isinstance(entry, dict):
            continue
        number = nonnegative_integer(entry.get("value"))
        if number is None or number == 0:
            continue
        if number in entries:
            duplicates.add(number)
        entries[number] = entry
    for number in duplicates:
        del entries[number]

    return entries


def eligible_channels(band):
    """Return candidates unblocked according to AVM, with a known count."""
    return {
        number: entry for number, entry in channel_entries(band).items()
        if nonnegative_integer(entry.get("envApCount")) is not None
        and entry.get("blocked") is False
        and entry.get("interference") is not True
    }


def analyze_channels(band, current_channel, mean_counts=None, overlap_means=None):
    """Rank the reported individual channels, not full bonded configurations.

    No channel is proposed if its blocking status or count is unknown.
    A reported interference flag excludes a candidate; an unknown interference
    or DFS status is surfaced rather than interpreted as a known safe state.
    """
    result = {
        "recommended_channel": None,
        "current_index": None,
        "current_network_count": None,
        "recommended_network_count": None,
        "recommended_mean_network_count": None,
        "overlap_considered": False,
        "recommended_adjacent_weight": None,
        "recommended_dfs": None,
        "recommended_interference": None,
        "candidate_count": 0,
        "reason": "missing_data",
    }
    channels = band.get("channels") if isinstance(band, dict) else None
    if not isinstance(channels, list):
        return result

    entries = channel_entries(band)
    current = entries.get(current_channel, {})
    count = nonnegative_integer(current.get("envApCount"))
    if count is not None:
        result["current_network_count"] = count
        # A monotonic heuristic, not a radio measurement or probability.
        result["current_index"] = round(100 / (1 + count / INDEX_SCALE), 1)

    eligible = eligible_channels(band)
    ranked_channels = {number for number in eligible if mean_counts is None or number in mean_counts}
    # All ranked candidates must have comparable overlap observations.
    use_overlap = bool(ranked_channels and overlap_means is not None and ranked_channels <= overlap_means.keys())
    result["overlap_considered"] = use_overlap
    candidates = []
    for number, entry in eligible.items():
        count = nonnegative_integer(entry.get("envApCount"))
        if mean_counts is not None and number not in mean_counts:
            continue
        mean_count = mean_counts[number] if mean_counts is not None else count
        # Prefer an explicit lack of interference; prefer the current channel
        # on otherwise equal observations to avoid needless channel changes.
        rank = (
            entry.get("interference") is not False,
            mean_count,
            overlap_means[number] if use_overlap else 0,
            number != current_channel,
            entry.get("dfs") is not False,
            number,
        )
        candidates.append((rank, number, entry, count))

    result["candidate_count"] = len(candidates)
    if not candidates:
        result["reason"] = "warming_up" if mean_counts is not None and eligible_channels(band) else "no_candidate"
        return result

    _, number, entry, count = min(candidates, key=lambda item: item[0])
    result.update(
        recommended_channel=number,
        recommended_network_count=count,
        recommended_mean_network_count=round(mean_counts[number], 2) if mean_counts is not None else None,
        recommended_adjacent_weight=round(overlap_means[number], 2) if use_overlap else None,
        recommended_dfs=entry.get("dfs") if type(entry.get("dfs")) is bool else None,
        recommended_interference=(
            entry.get("interference") if type(entry.get("interference")) is bool else None
        ),
        reason="current_preferred" if number == current_channel else "candidate",
    )
    return result


def airtime_warning(samples, threshold=AIRTIME_WARNING_THRESHOLD):
    """Flag high individual AVM series values; never rely on their capped sum."""
    if not samples or not isinstance(samples[-1], dict):
        return None
    sample = samples[-1]
    values = (sample.get("tx_percent"), sample.get("rx_percent"))
    if not all(
        type(value) in (int, float) and 0 <= value <= 100 for value in values
    ):
        return None
    return any(value >= threshold for value in values)
