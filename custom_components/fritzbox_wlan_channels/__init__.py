"""FRITZ!Box WLAN channel overview integration."""
from __future__ import annotations

from datetime import timedelta
from pathlib import Path
import logging

import aiohttp
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import TimestampDataUpdateCoordinator, UpdateFailed

from .client import FritzBoxApiError, FritzBoxClient
from .const import CONF_HOST, CONF_PASSWORD, CONF_USERNAME, DOMAIN

PLATFORMS = [Platform.SENSOR]
CARD_URL = "/fritzbox_wlan_channels/fritzbox-wlan-card.js"


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Serve the integration's own Lovelace card JavaScript."""
    card_path = Path(__file__).parent / "www" / "fritzbox-wlan-card.js"
    await hass.http.async_register_static_paths([
        StaticPathConfig(CARD_URL, str(card_path), cache_headers=False)
    ])
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    session = async_get_clientsession(hass)
    client = FritzBoxClient(
        entry.data[CONF_HOST], entry.data[CONF_USERNAME], entry.data[CONF_PASSWORD], session
    )

    async def async_update_data():
        try:
            return await client.async_get_channel_data()
        except (aiohttp.ClientError, FritzBoxApiError) as err:
            raise UpdateFailed(f"Fehler beim Abrufen der FRITZ!Box-Kanaldaten: {err}") from err

    coordinator = TimestampDataUpdateCoordinator(
        hass,
        logger=logging.getLogger(__name__),
        name=entry.title,
        update_method=async_update_data,
        update_interval=timedelta(seconds=60),
    )
    await coordinator.async_config_entry_first_refresh()
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = {"coordinator": coordinator, "client": client}
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        entry_data = hass.data[DOMAIN].pop(entry.entry_id)
        unsubscribe = entry_data.get("unsubscribe_dynamic_sensors")
        if unsubscribe:
            unsubscribe()
    return unload_ok
