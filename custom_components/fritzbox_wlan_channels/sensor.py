"""Sensors for FRITZ!Box WLAN channel and radio environment data."""
from __future__ import annotations

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .analysis import AIRTIME_WARNING_THRESHOLD, airtime_warning, analyze_channels, nonnegative_integer
from .const import DOMAIN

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


def _scanlist(data: dict) -> list[dict]:
    """AVM firmware variants put scanlist either beside or inside environment.data."""
    root = _environment_root(data)
    entries = _environment(data).get("scanlist")
    if not isinstance(entries, list):
        entries = root.get("scanlist", [])
    return [item for item in entries if isinstance(item, dict)] if isinstance(entries, list) else []


def _foreign_networks(data: dict, band_key: str) -> list[dict]:
    return [
        item for item in _scanlist(data)
        if item.get("isEnvNet") is True and item.get("bandId") == band_key
    ]



def _airtime_samples(band: dict) -> list[dict]:
    """Decode AVM's airtimedata series into the two percentage curves.

    FRITZ!OS emits a comma-separated header followed by ``tx:rx`` samples.
    The values are the two series shown in AVM's channel-utilization chart:
    own transmissions and received/foreign WLAN activity.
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


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]["coordinator"]
    data = coordinator.data or {}
    entities = []
    known_channels: set[tuple[str, int]] = set()
    for band_key, label in BANDS:
        entities.append(FritzBoxBandSensor(coordinator, entry, band_key, label))
        entities.append(FritzBoxForeignNetworksSensor(coordinator, entry, band_key, label))
        entities.append(FritzBoxChannelWidthSensor(coordinator, entry, band_key, label))
        entities.append(FritzBoxAirtimeSensor(coordinator, entry, band_key, label))
        entities.append(FritzBoxAirtimeComponentSensor(
            coordinator, entry, band_key, label, "tx_percent", "Senden"
        ))
        entities.append(FritzBoxAirtimeComponentSensor(
            coordinator, entry, band_key, label, "rx_percent", "Empfangen"
        ))

        for metric, suffix in (
            ("recommended_channel", "Kanalempfehlung"),
            ("current_index", "Umgebungsindex"),
            ("airtime_warning", "Auslastungshinweis"),
        ):
            entities.append(FritzBoxAnalysisSensor(
                coordinator, entry, band_key, label, metric, suffix
            ))

        # One numeric sensor per channel allows native HA history/graph cards
        # to plot channel occupancy over time.
        for channel_number in sorted(_channel_numbers(data, band_key)):
            known_channels.add((band_key, channel_number))
            entities.append(FritzBoxChannelOccupancySensor(
                coordinator, entry, band_key, label, channel_number
            ))
    entities.extend([FritzBoxConnectionStatusSensor(coordinator, entry), FritzBoxLastSuccessfulUpdateSensor(coordinator, entry), FritzBoxDataQualitySensor(coordinator, entry)])
    async_add_entities(entities)

    # Channel lists can change after a rescan or a FRITZ!OS configuration
    # change. Add newly discovered channel sensors without duplicating entities.
    def _add_new_channel_sensors():
        latest = coordinator.data or {}
        new_entities = []
        for band_key, label in BANDS:
            for channel_number in sorted(_channel_numbers(latest, band_key)):
                key = (band_key, channel_number)
                if key in known_channels:
                    continue
                known_channels.add(key)
                new_entities.append(FritzBoxChannelOccupancySensor(
                    coordinator, entry, band_key, label, channel_number
                ))
        if new_entities:
            async_add_entities(new_entities)

    hass.data[DOMAIN][entry.entry_id]["unsubscribe_dynamic_sensors"] = (
        coordinator.async_add_listener(_add_new_channel_sensors)
    )


class _FritzBoxEntity(CoordinatorEntity, SensorEntity):
    _attr_icon = "mdi:wifi"

    def __init__(self, coordinator, entry: ConfigEntry, band_key: str, label: str, suffix: str):
        super().__init__(coordinator)
        self.band_key = band_key
        self.label = label
        host = entry.data.get("host", "")
        host_label = host.replace("http://", "").replace("https://", "").rstrip("/")
        self._host = host
        self._entry = entry
        if suffix == "Kanal":
            # Preserve the entity IDs from v0.1-v0.3 during upgrades.
            legacy_key = {"24ghz": "2_4_ghz", "5ghz": "5_ghz", "6ghz": "6_ghz"}[band_key]
            self._attr_name = f"{host_label} – WLAN Kanal {label}"
            self._attr_unique_id = f"{entry.entry_id}_{legacy_key}_channel"
        else:
            self._attr_name = f"{host_label} – WLAN {label} {suffix}"
            self._attr_unique_id = f"{entry.entry_id}_{band_key}_{suffix.lower().replace(' ', '_')}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=entry.title,
            manufacturer="AVM",
            model="FRITZ!Box / Mesh-Knoten",
            configuration_url=host or None,
        )

    @property
    def band(self) -> dict:
        return _band_data(self.coordinator.data or {}, self.band_key)

    @property
    def extra_state_attributes(self):
        band = self.band
        return {
            "frequency_band": self.label,
            "router_host": self._host,
            "supported": bool(band),
            "current_channel": _used_channel(band),
            "channel_width_mhz": _channel_width(band),
            "foreign_network_count": len(_foreign_networks(self.coordinator.data or {}, self.band_key)),
            "foreign_networks": _foreign_networks(self.coordinator.data or {}, self.band_key),
            "last_scan_time": band.get("lastScantime"),
            "connection_ok": self.coordinator.last_update_success,
            "last_successful_update": (self.coordinator.last_update_success_time.isoformat() if getattr(self.coordinator, "last_update_success_time", None) else None),
            "last_update_error": ("Abfrage fehlgeschlagen" if not self.coordinator.last_update_success else None),
        }


class FritzBoxBandSensor(_FritzBoxEntity):
    """Current primary channel."""

    def __init__(self, coordinator, entry, band_key, label):
        super().__init__(coordinator, entry, band_key, label, "Kanal")
        self._attr_native_unit_of_measurement = None
        self._attr_icon = "mdi:wifi"

    @property
    def native_value(self):
        return _used_channel(self.band)

    @property
    def extra_state_attributes(self):
        attrs = super().extra_state_attributes
        attrs.update({
            "current_wlan_mode": self.band.get("currentWlanMode"),
            "channel_select_mode": _environment(self.coordinator.data or {}).get("channelSelectMode"),
            "channels": self.band.get("channels", []),
        })
        return attrs


class FritzBoxAnalysisSensor(_FritzBoxEntity):
    """Read-only recommendation, network density index and airtime hint."""

    def __init__(self, coordinator, entry, band_key, label, metric, suffix):
        super().__init__(coordinator, entry, band_key, label, suffix)
        self.metric = metric
        self._attr_unique_id = f"{entry.entry_id}_{band_key}_{metric}"
        self._attr_icon = {
            "recommended_channel": "mdi:wifi-check",
            "current_index": "mdi:chart-line",
            "airtime_warning": "mdi:alert-circle-outline",
        }[metric]
        if metric == "current_index":
            self._attr_native_unit_of_measurement = "Punkte"
            self._attr_state_class = "measurement"
            self._attr_suggested_display_precision = 1

    @property
    def native_value(self):
        if not self.coordinator.last_update_success:
            return None
        if self.metric == "airtime_warning":
            warning = airtime_warning(_airtime_samples(self.band))
            return None if warning is None else ("Erhöht" if warning else "Unter Schwelle")
        return analyze_channels(self.band, _used_channel(self.band))[self.metric]

    @property
    def extra_state_attributes(self):
        attrs = {
            "router_host": self._host,
            "frequency_band": self.label,
            "analysis_metric": self.metric,
            "connection_ok": self.coordinator.last_update_success,
        }
        if not self.coordinator.last_update_success:
            return attrs
        if self.metric == "airtime_warning":
            attrs["threshold_percent"] = AIRTIME_WARNING_THRESHOLD
        elif self.metric == "recommended_channel":
            attrs.update(analyze_channels(self.band, _used_channel(self.band)))
        else:
            attrs["index_source"] = "envApCount"
            attrs["index_note"] = "Heuristischer Index (0–100 Punkte), keine WLAN-Qualitätsmessung"
            attrs["current_network_count"] = analyze_channels(
                self.band, _used_channel(self.band)
            )["current_network_count"]
        return attrs


class FritzBoxChannelWidthSensor(_FritzBoxEntity):
    """Configured/active channel width in MHz."""

    _attr_icon = "mdi:arrow-expand-horizontal"
    _attr_native_unit_of_measurement = "MHz"

    def __init__(self, coordinator, entry, band_key, label):
        super().__init__(coordinator, entry, band_key, label, "Kanalbreite")

    @property
    def native_value(self):
        return _channel_width(self.band)


class FritzBoxForeignNetworksSensor(_FritzBoxEntity):
    """Count of external access points found on this frequency band."""

    _attr_native_unit_of_measurement = "Netze"
    _attr_icon = "mdi:wifi-strength-2"

    def __init__(self, coordinator, entry, band_key, label):
        super().__init__(coordinator, entry, band_key, label, "Fremdnetze")

    @property
    def native_value(self):
        if not self.band:
            return None
        return len(_foreign_networks(self.coordinator.data or {}, self.band_key))

    @property
    def extra_state_attributes(self):
        attrs = super().extra_state_attributes
        attrs["networks"] = _foreign_networks(self.coordinator.data or {}, self.band_key)
        return attrs


class FritzBoxChannelOccupancySensor(_FritzBoxEntity):
    """Number of access points reported on a particular channel by AVM."""

    _attr_icon = "mdi:chart-bar"
    _attr_native_unit_of_measurement = "Netze"
    _attr_state_class = "measurement"

    def __init__(self, coordinator, entry, band_key, label, channel_number: int):
        self.channel_number = channel_number
        super().__init__(coordinator, entry, band_key, label, f"Kanal {channel_number} Netze")
        self._attr_unique_id = f"{entry.entry_id}_{band_key}_channel_{channel_number}_networks"

    @property
    def _channel(self):
        return next(
            (item for item in _channel_entries(self.coordinator.data or {}, self.band_key)
             if str(item.get("value")) == str(self.channel_number)),
            {},
        )

    @property
    def native_value(self):
        value = self._channel.get("envApCount")
        try:
            return int(value) if value is not None else None
        except (TypeError, ValueError):
            return None

    @property
    def extra_state_attributes(self):
        attrs = super().extra_state_attributes
        attrs.update({
            "channel": self.channel_number,
            "is_current_channel": self._channel.get("usedChannel") is True
                or _used_channel(self.band) == self.channel_number,
            "channel_width_mhz": self._channel.get("channelwidth"),
            "interference": self._channel.get("interference"),
            "dfs": self._channel.get("dfs"),
            "blocked": self._channel.get("blocked"),
            "clear": self._channel.get("clear"),
        })
        return attrs


class FritzBoxAirtimeSensor(_FritzBoxEntity):
    """Latest measured radio-channel utilization from AVM airtime samples."""

    _attr_icon = "mdi:chart-areaspline"
    _attr_native_unit_of_measurement = "%"
    _attr_suggested_display_precision = 1
    _attr_state_class = "measurement"

    def __init__(self, coordinator, entry, band_key, label):
        super().__init__(coordinator, entry, band_key, label, "Funkauslastung")

    @property
    def native_value(self):
        samples = _airtime_samples(self.band)
        return round(samples[-1]["total_percent"], 1) if samples else None

    @property
    def extra_state_attributes(self):
        attrs = super().extra_state_attributes
        samples = _airtime_samples(self.band)
        attrs.update({
            "tx_percent": samples[-1]["tx_percent"] if samples else None,
            "rx_percent": samples[-1]["rx_percent"] if samples else None,
            "airtime_samples": samples[-120:],
            "airtime_sample_count": len(samples),
            "airtime_source": "FRITZ!OS airtimedata",
            "airtime_note": "Summe der beiden AVM-Kurven, auf 100 % begrenzt",
        })
        return attrs



class FritzBoxAirtimeComponentSensor(_FritzBoxEntity):
    """Separate TX/RX measurement for reliable Home Assistant history graphs."""

    _attr_icon = "mdi:chart-line"
    _attr_native_unit_of_measurement = "%"
    _attr_suggested_display_precision = 1
    _attr_state_class = "measurement"

    def __init__(self, coordinator, entry, band_key, label, metric: str, suffix: str):
        self.metric = metric
        super().__init__(coordinator, entry, band_key, label, f"Funkauslastung {suffix}")

    @property
    def native_value(self):
        samples = _airtime_samples(self.band)
        if not samples:
            return None
        return round(samples[-1][self.metric], 1)

    @property
    def extra_state_attributes(self):
        attrs = super().extra_state_attributes
        attrs.update({
            "measurement": "tx" if self.metric == "tx_percent" else "rx",
            "airtime_source": "FRITZ!OS airtimedata",
            "sample_timestamp": _airtime_samples(self.band)[-1].get("timestamp")
                if _airtime_samples(self.band) else None,
        })
        return attrs

 
class FritzBoxConnectionStatusSensor(CoordinatorEntity, SensorEntity):
    """Expose the current FRITZ!Box polling status."""

    _attr_icon = "mdi:lan-connect"
    _attr_entity_category = "diagnostic"

    def __init__(self, coordinator, entry: ConfigEntry):
        super().__init__(coordinator)
        host = entry.data.get("host", "").replace("http://", "").replace("https://", "").rstrip("/")
        self._attr_name = f"{host} – FRITZ!Box Verbindungsstatus"
        self._attr_unique_id = f"{entry.entry_id}_connection_status"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name=entry.title, manufacturer="AVM", model="FRITZ!Box / Mesh-Knoten", configuration_url=entry.data.get("host") or None)

    @property
    def available(self):
        return True

    @property
    def native_value(self):
        return "Verbunden" if self.coordinator.last_update_success else "Fehler"


class FritzBoxLastSuccessfulUpdateSensor(CoordinatorEntity, SensorEntity):
    """Timestamp of the last successful data refresh."""

    _attr_icon = "mdi:clock-check-outline"
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_entity_category = "diagnostic"

    def __init__(self, coordinator, entry: ConfigEntry):
        super().__init__(coordinator)
        host = entry.data.get("host", "").replace("http://", "").replace("https://", "").rstrip("/")
        self._attr_name = f"{host} – Letzte erfolgreiche Aktualisierung"
        self._attr_unique_id = f"{entry.entry_id}_last_successful_update"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name=entry.title, manufacturer="AVM", model="FRITZ!Box / Mesh-Knoten", configuration_url=entry.data.get("host") or None)

    @property
    def available(self):
        return True

    @property
    def native_value(self):
        return getattr(self.coordinator, "last_update_success_time", None)


class FritzBoxDataQualitySensor(CoordinatorEntity, SensorEntity):
    """Count malformed channel records in the latest FRITZ!OS response."""

    _attr_icon = "mdi:database-alert-outline"
    _attr_native_unit_of_measurement = "Einträge"
    _attr_entity_category = "diagnostic"

    def __init__(self, coordinator, entry: ConfigEntry):
        super().__init__(coordinator)
        host = entry.data.get("host", "").replace("http://", "").replace("https://", "").rstrip("/")
        self._attr_name = f"{host} – Ungültige Kanaleinträge"
        self._attr_unique_id = f"{entry.entry_id}_invalid_channel_entries"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name=entry.title, manufacturer="AVM", model="FRITZ!Box / Mesh-Knoten", configuration_url=entry.data.get("host") or None)

    @property
    def native_value(self):
        data = self.coordinator.data or {}
        invalid = 0
        for band_key, _label in BANDS:
            channels = _band_data(data, band_key).get("channels", [])
            if not isinstance(channels, list):
                invalid += 1
                continue
            for channel in channels:
                if not isinstance(channel, dict):
                    invalid += 1
                    continue
                try:
                    if int(channel.get("value")) <= 0:
                        invalid += 1
                except (TypeError, ValueError):
                    invalid += 1
        return invalid
