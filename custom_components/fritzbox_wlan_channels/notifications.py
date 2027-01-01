"""One optional persistent notification per router/band warning episode."""
from .const import DOMAIN
from .data import BANDS


class NotificationManager:
    def __init__(self, settings, entry_id, title):
        self.settings = settings
        self.entry_id = entry_id
        self.title = title
        # Initially remove notifications left over from a previous HA session.
        self._active = {key: None for key, _ in BANDS}

    async def sync(self, results, send):
        """Apply transitions; send(action, payload) returns True on success."""
        for key, label in BANDS:
            active = (
                self.settings.notify_high_airtime
                and getattr(self.settings, f"alerts_{key}")
                and results.get(key, {}).get("airtime_warning") == "Erhöht"
            )
            if active == self._active[key]:
                continue
            payload = {"notification_id": f"{DOMAIN}_{self.entry_id}_{key}_high_airtime"}
            if active:
                payload.update(
                    title=f"FRITZ!Box WLAN – {label}",
                    message=(
                        f"{self.title}: AVM-TX- oder RX-Einzelwert "
                        f"bei {self.settings.warning_polls} aufeinanderfolgenden Abrufen "
                        f"mindestens {self.settings.warning_threshold} %. "
                        "Dies ist ein Hinweis, keine gemessene Gesamtkanalauslastung."
                    ),
                )
            if await send("create" if active else "dismiss", payload):
                self._active[key] = active
