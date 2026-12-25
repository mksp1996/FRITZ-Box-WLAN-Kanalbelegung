"""Sensors for FRITZ!Box WLAN channel and radio environment data."""
from __future__ import annotations

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN

from .data import (
    BANDS, _airtime_samples, _band_data, _channel_entries, _channel_numbers,
    _channel_width, _environment, _foreign_networks, _used_channel,
)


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
            ("tx_average", "Senden Durchschnitt"),
            ("rx_average", "Empfangen Durchschnitt"),
            ("tx_peak", "Senden Spitzenwert"),
            ("rx_peak", "Empfangen Spitzenwert"),
            ("scan_count", "Umgebung"),
            ("strongest_signal_dbm", "Stärkstes Fremdsignal"),
            ("diagnosis_status", "Diagnose"),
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
    # Network lists are useful live but can contain SSIDs and MACs. Retain the
    # numeric state history, not repeated detailed scan lists in Recorder.
    _unrecorded_attributes = frozenset({
        "foreign_networks", "networks", "scan_networks", "overlap_channels"
    })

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
    """Expose the single monitoring snapshot produced by the coordinator."""

    def __init__(self, coordinator, entry, band_key, label, metric, suffix):
        super().__init__(coordinator, entry, band_key, label, suffix)
        self.metric = metric
        self._attr_unique_id = f"{entry.entry_id}_{band_key}_{metric}"
        self._attr_icon = {
            "recommended_channel": "mdi:wifi-check",
            "current_index": "mdi:chart-line",
            "airtime_warning": "mdi:alert-circle-outline",
            "scan_count": "mdi:wifi-marker",
            "strongest_signal_dbm": "mdi:wifi-strength-3",
            "diagnosis_status": "mdi:wifi-alert",
        }.get(metric, "mdi:chart-areaspline")
        if metric == "current_index" or metric in ("tx_average", "rx_average", "tx_peak", "rx_peak"):
            self._attr_native_unit_of_measurement = "Punkte" if metric == "current_index" else "%"
            self._attr_state_class = "measurement"
            self._attr_suggested_display_precision = 1
        elif metric == "scan_count":
            self._attr_native_unit_of_measurement = "Einträge"
            self._attr_state_class = "measurement"
        elif metric == "strongest_signal_dbm":
            self._attr_native_unit_of_measurement = "dBm"
            self._attr_state_class = "measurement"
            self._attr_suggested_display_precision = 1

    @property
    def snapshot(self):
        if not self.coordinator.last_update_success:
            return {}
        return (self.coordinator.data or {}).get("monitoring", {}).get(self.band_key, {})

    @property
    def native_value(self):
        return self.snapshot.get(self.metric)

    @property
    def extra_state_attributes(self):
        attrs = {
            "router_host": self._host,
            "frequency_band": self.label,
            "analysis_metric": self.metric,
            "connection_ok": self.coordinator.last_update_success,
        }
        snapshot = self.snapshot
        if not snapshot:
            return attrs
        if self.metric == "diagnosis_status":
            attrs.update({key: value for key, value in snapshot.items()
                          if key.startswith("diagnosis_") and key != "diagnosis_status"})
        elif self.metric == "airtime_warning":
            attrs.update({key: snapshot.get(key) for key in (
                "threshold_percent", "warning_polls", "consecutive_high_polls", "scan_interval"
            )})
        elif self.metric == "recommended_channel":
            attrs.update({key: snapshot.get(key) for key in (
                "recommended_channel", "current_index", "current_network_count",
                "recommended_network_count", "recommended_mean_network_count",
                "recommended_dfs", "recommended_interference", "candidate_count", "reason",
                "recommended_observations", "window_polls", "min_recommendation_polls",
                "overlap_considered", "recommended_adjacent_weight",
            )})
        elif self.metric == "current_index":
            attrs["index_source"] = "envApCount"
            attrs["index_note"] = "Heuristischer Index (0–100 Punkte), keine WLAN-Qualitätsmessung"
            attrs["current_network_count"] = snapshot.get("current_network_count")
        elif self.metric == "scan_count":
            attrs.update({key: snapshot.get(key) for key in (
                "scan_count", "scan_networks", "scan_channel_count", "scan_dbm_count",
                "scan_percent_count", "strongest_signal_dbm", "scan_complete",
                "overlap_channels", "overlap_known_count", "overlap_model_ready",
                "scan_current_channel",
            )})
        elif self.metric == "strongest_signal_dbm":
            attrs["scan_dbm_count"] = snapshot.get("scan_dbm_count")
            attrs["scan_count"] = snapshot.get("scan_count")
            attrs["signal_note"] = "Stärkster interpretierbarer negativer AVM-Signalwert; Einheit dBm nicht am Gerät verifiziert"
        else:
            attrs.update({key: snapshot.get(key) for key in (
                "airtime_observations", "window_polls", "scan_interval"
            )})
            attrs["airtime_source"] = "Letzter gültiger Einzelwert pro Abruf (FRITZ!OS airtimedata)"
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
