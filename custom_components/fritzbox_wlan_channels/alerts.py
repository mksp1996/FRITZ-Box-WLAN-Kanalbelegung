"""Debounced local alert episodes, independent of Home Assistant's runtime."""
from dataclasses import dataclass

from .const import DOMAIN
from .data import BANDS

EVENT_WLAN_ALERT = f"{DOMAIN}_alert"


@dataclass
class Episode:
    """Unknown observations interrupt confirmation, but cannot resolve an alert."""

    active: bool = False
    streak: int = 0

    def observe(self, value, start_polls, end_polls):
        if value is None or value == self.active:
            self.streak = 0
            return None
        self.streak += 1
        if self.streak < (start_polls if value else end_polls):
            return None
        self.active = value
        self.streak = 0
        return "started" if value else "resolved"


class AlertManager:
    """One bounded, independent state machine per router, band and condition."""

    def __init__(self, settings, entry_id, title):
        self.settings = settings
        self.entry_id = entry_id
        self.title = title
        self._episodes = {
            key: {kind: Episode() for kind in ("high_airtime", "channel_flags", "channel_data")}
            for key, _ in BANDS
        }
        self._seen_channel = set()
        self._notice = {key: None for key, _ in BANDS}

    @staticmethod
    def _channel(snapshot):
        value = snapshot.get("diagnosis_channel")
        return value if type(value) is int and value > 0 else None

    @staticmethod
    def _flags(snapshot, channel):
        if channel is None:
            return None
        blocked = snapshot.get("diagnosis_blocked")
        interference = snapshot.get("diagnosis_interference")
        if blocked is True or interference is True:
            return True
        if blocked is False and interference is False:
            return False
        return None

    @staticmethod
    def _airtime(snapshot, channel):
        if channel is None:
            return None
        warning = snapshot.get("airtime_warning")
        if warning == "Erhöht":
            return True
        if warning == "Unter Schwelle":
            return False
        # A warm-up or incomplete observation is not evidence of recovery.
        return None

    def _event(self, key, label, kind, phase, snapshot, channel):
        # Explicit allowlist: no credentials, scan lists, SSIDs or raw router data.
        return {
            "entry_id": self.entry_id,
            "router_name": self.title,
            "frequency_band": key,
            "band_label": label,
            "kind": kind,
            "phase": phase,
            "channel": channel,
            "blocked": snapshot.get("diagnosis_blocked") if channel is not None else None,
            "interference": snapshot.get("diagnosis_interference") if channel is not None else None,
            "airtime_warning": snapshot.get("airtime_warning") if channel is not None else None,
            "threshold_percent": self.settings.warning_threshold,
        }

    def _notice_payload(self, key):
        return {"notification_id": f"{DOMAIN}_{self.entry_id}_{key}_channel_flags"}

    async def _sync_notice(self, key, label, active, send):
        if active == self._notice[key]:
            return
        payload = self._notice_payload(key)
        if active:
            payload.update(
                title=f"FRITZ!Box WLAN – Kanalhinweis ({label})",
                message=(
                    f"{self.title}: Bei den letzten bestätigten Abrufen meldete FRITZ!OS "
                    "einen blockierten Kanal oder eine Störung. Fehlende Daten sind keine Entwarnung. "
                    "Kanal und WLAN-Umgebung prüfen; es werden keine Routereinstellungen geändert."
                ),
            )
        if await send("create" if active else "dismiss", payload):
            self._notice[key] = active

    async def sync(self, results, send, emit):
        """Advance once per poll. 'emit' is synchronous; 'send' returns success."""
        confirm = self.settings.alert_confirm_polls
        for key, label in BANDS:
            enabled = getattr(self.settings, f"alerts_{key}")
            snapshot = results.get(key, {})
            channel = self._channel(snapshot)
            episodes = self._episodes[key]
            if enabled and (self.settings.emit_alert_events or self.settings.notify_channel_flags):
                if channel is not None:
                    self._seen_channel.add(key)
                for kind, value in (
                    ("high_airtime", self._airtime(snapshot, channel)),
                    ("channel_flags", self._flags(snapshot, channel)),
                    ("channel_data", channel is None if key in self._seen_channel else None),
                ):
                    if kind != "channel_flags" and not self.settings.emit_alert_events:
                        continue
                    # High airtime is already debounced by the existing monitor.
                    phase = episodes[kind].observe(value, 1 if kind == "high_airtime" else confirm, confirm)
                    if phase is not None and self.settings.emit_alert_events:
                        if kind == "channel_data":
                            phase = "unavailable" if phase == "started" else "restored"
                        emit(self._event(key, label, kind, phase, snapshot, channel))
            await self._sync_notice(
                key, label, enabled and self.settings.notify_channel_flags and episodes["channel_flags"].active,
                send,
            )

    async def close(self, send):
        """Remove owned notifications without emitting recovery during unload."""
        for key, label in BANDS:
            await self._sync_notice(key, label, False, send)
