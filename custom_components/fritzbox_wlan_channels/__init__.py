"""FRITZ!Box WLAN channel overview integration."""
from __future__ import annotations

import asyncio
from datetime import timedelta
from pathlib import Path
import logging

import aiohttp
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.update_coordinator import TimestampDataUpdateCoordinator, UpdateFailed

from .alerts import AlertManager, EVENT_WLAN_ALERT
from .client import FritzBoxApiError, FritzBoxClient
from .const import CONF_HOST, CONF_PASSWORD, CONF_USERNAME, DOMAIN
from .monitoring import RouterMonitor
from .notifications import NotificationManager
from .settings import MonitoringSettings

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

    settings = MonitoringSettings.from_options(entry.options)
    monitor = RouterMonitor(settings)
    notifications = NotificationManager(settings, entry.entry_id, entry.title)
    alerts = AlertManager(settings, entry.entry_id, entry.title)
    notification_lock = asyncio.Lock()
    notifications_closed = False

    async def async_send_notification(action, payload):
        try:
            await hass.services.async_call(
                "persistent_notification", action, payload, blocking=True
            )
            return True
        except HomeAssistantError as err:
            # Notification errors must not invalidate measurements.
            logging.getLogger(__name__).warning("WLAN-Hinweis konnte nicht aktualisiert werden: %s", err)
            return False

    def emit_alert(payload):
        try:
            hass.bus.async_fire(EVENT_WLAN_ALERT, payload)
        except HomeAssistantError as err:
            logging.getLogger(__name__).warning("WLAN-Ereignis konnte nicht gesendet werden: %s", err)

    async def async_sync_notifications(results):
        async with notification_lock:
            if not notifications_closed:
                await notifications.sync(results, async_send_notification)
                await alerts.sync(results, async_send_notification, emit_alert)

    async def async_close_notifications():
        nonlocal notifications_closed
        notifications_closed = True
        async with notification_lock:
            await notifications.sync({}, async_send_notification)
            await alerts.close(async_send_notification)

    async def async_update_data():
        try:
            data = await client.async_get_channel_data()
        except (aiohttp.ClientError, FritzBoxApiError, TimeoutError, ValueError) as err:
            monitor.reset()
            await async_sync_notifications({})
            raise UpdateFailed(f"Fehler beim Abrufen der FRITZ!Box-Kanaldaten: {err}") from err
        # Called once per successful polling cycle, not once per sensor property.
        results = monitor.update(data)
        await async_sync_notifications(results)
        return {**data, "monitoring": results}

    coordinator = TimestampDataUpdateCoordinator(
        hass,
        logger=logging.getLogger(__name__),
        name=entry.title,
        update_method=async_update_data,
        update_interval=timedelta(seconds=settings.scan_interval),
    )
    await coordinator.async_config_entry_first_refresh()
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = {"coordinator": coordinator, "client": client, "clear_notifications": async_close_notifications}
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        entry_data = hass.data[DOMAIN].pop(entry.entry_id)
        unsubscribe = entry_data.get("unsubscribe_dynamic_sensors")
        if unsubscribe:
            unsubscribe()
        await entry_data["clear_notifications"]()
    return unload_ok
