"""Config flow."""
from __future__ import annotations

import aiohttp
import voluptuous as vol
from homeassistant import config_entries
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.core import callback

from .client import FritzBoxApiError, FritzBoxClient
from .const import CONF_HOST, DOMAIN
from .settings import BOOLEAN_DEFAULTS, LIMITS, MonitoringSettings


class FritzBoxWlanConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry):
        return FritzBoxWlanOptionsFlow()

    async def async_step_user(self, user_input=None):
        errors = {}
        if user_input is not None:
            user_input.setdefault(CONF_USERNAME, "")
            host = user_input[CONF_HOST].strip().rstrip("/")
            if not host.startswith(("http://", "https://")):
                host = "http://" + host
            user_input[CONF_HOST] = host
            try:
                timeout = aiohttp.ClientTimeout(total=15)
                async with aiohttp.ClientSession(timeout=timeout) as session:
                    client = FritzBoxClient(host, user_input[CONF_USERNAME], user_input[CONF_PASSWORD], session)
                    await client._login()
                await self.async_set_unique_id(host.lower())
                self._abort_if_unique_id_configured()
                # One config entry per reachable FRITZ!Box / Mesh node.
                display_host = host.removeprefix("http://").removeprefix("https://").rstrip("/")
                return self.async_create_entry(title=f"FRITZ!Box WLAN – {display_host}", data=user_input)
            except (aiohttp.ClientError, FritzBoxApiError, ValueError):
                errors["base"] = "cannot_connect"

        schema = vol.Schema({
            vol.Required(CONF_HOST, default="fritz.box"): str,
            vol.Optional(CONF_USERNAME, default=""): str,
            vol.Required(CONF_PASSWORD): str,
        })
        return self.async_show_form(step_id="user", data_schema=schema, errors=errors)


class FritzBoxWlanOptionsFlow(config_entries.OptionsFlowWithReload):
    """Update monitoring options and reload this existing router entry."""

    async def async_step_init(self, user_input=None):
        if user_input is not None:
            return self.async_create_entry(title="", data=user_input)
        settings = MonitoringSettings.from_options(self.config_entry.options)
        schema = {
            vol.Required(key, default=getattr(settings, key)): vol.All(
                int, vol.Range(min=low, max=high)
            )
            for key, (_default, low, high) in LIMITS.items()
        }
        for key in BOOLEAN_DEFAULTS:
            schema[vol.Required(key, default=getattr(settings, key))] = bool
        return self.async_show_form(step_id="init", data_schema=vol.Schema(schema))
