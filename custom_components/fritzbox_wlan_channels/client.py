"""Client for the FRITZ!OS channel overview (undocumented data.lua endpoint)."""
from __future__ import annotations

import hashlib
import logging
import re
from urllib.parse import urljoin

import aiohttp

_LOGGER = logging.getLogger(__name__)


class FritzBoxApiError(Exception):
    """FRITZ!Box API error."""


class FritzBoxClient:
    def __init__(self, host: str, username: str, password: str, session: aiohttp.ClientSession):
        self.base = host.rstrip("/") + "/"
        self.username = username
        self.password = password
        self.session = session
        self.sid: str | None = None

    async def _login(self) -> str:
        url = urljoin(self.base, "login_sid.lua")
        async with self.session.get(url) as response:
            response.raise_for_status()
            xml = await response.text()
        challenge = re.search(r"<Challenge>(.*?)</Challenge>", xml)
        sid = re.search(r"<SID>(.*?)</SID>", xml)
        if not challenge or not sid:
            raise FritzBoxApiError("FRITZ!Box lieferte keine gültige Login-Challenge.")
        if sid.group(1) != "0000000000000000":
            self.sid = sid.group(1)
            return self.sid

        value = challenge.group(1)
        if value.startswith("2$"):
            # FRITZ!OS PBKDF2 challenge: 2$iter1$salt1$iter2$salt2
            try:
                _, iter1, salt1, iter2, salt2 = value.split("$")
                hash1 = hashlib.pbkdf2_hmac("sha256", self.password.encode(), bytes.fromhex(salt1), int(iter1))
                hash2 = hashlib.pbkdf2_hmac("sha256", hash1, bytes.fromhex(salt2), int(iter2))
                response_value = f"{salt2}${hash2.hex()}"
            except (ValueError, TypeError) as err:
                raise FritzBoxApiError("Unbekanntes FRITZ!Box-Challenge-Format.") from err
        else:
            # Legacy challenge-response, retained for older FRITZ!OS versions.
            digest = hashlib.md5(f"{value}-{self.password}".encode("utf-16le")).hexdigest()
            response_value = f"{value}-{digest}"

        async with self.session.get(url, params={"username": self.username, "response": response_value}) as response:
            response.raise_for_status()
            result = await response.text()
        new_sid = re.search(r"<SID>(.*?)</SID>", result)
        if not new_sid or new_sid.group(1) == "0000000000000000":
            raise FritzBoxApiError("Anmeldung fehlgeschlagen. Benutzername und Kennwort prüfen.")
        self.sid = new_sid.group(1)
        return self.sid

    async def _page(self, page: str, xhr_id: str = "all") -> dict:
        sid = self.sid or await self._login()
        url = urljoin(self.base, "data.lua")
        payload = {"xhr": "1", "sid": sid, "lang": "de", "page": page, "xhrId": xhr_id}
        async with self.session.post(url, data=payload) as response:
            response.raise_for_status()
            text = await response.text()
        try:
            data = await _parse_json(text)
        except ValueError as err:
            # A stale SID can return an HTML login page; retry once.
            if "sid" in text.lower() or "login" in text.lower():
                self.sid = None
                sid = await self._login()
                payload["sid"] = sid
                async with self.session.post(url, data=payload) as response:
                    response.raise_for_status()
                    data = await _parse_json(await response.text())
            else:
                raise FritzBoxApiError(f"FRITZ!Box lieferte für {page} keine JSON-Daten.") from err
        if not isinstance(data, dict):
            raise FritzBoxApiError(f"Unerwartetes Antwortformat für {page}.")
        return data

    async def async_get_channel_data(self) -> dict:
        """Fetch channel configuration and radio-environment data."""
        all_data = await self._page("chan", "all")
        environment = {}
        try:
            environment = await self._page("chan", "environment")
        except (aiohttp.ClientError, FritzBoxApiError) as err:
            _LOGGER.debug("FRITZ!Box environment endpoint not available: %s", err)
        return {"all": all_data, "environment": environment}


async def _parse_json(text: str):
    import json
    # AVM responses are normally JSON. Some firmware builds prepend whitespace/BOM.
    return json.loads(text.lstrip("\ufeff\n\r\t "))
