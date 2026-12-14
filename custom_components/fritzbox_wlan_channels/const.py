from datetime import timedelta

DOMAIN = "fritzbox_wlan_channels"
PLATFORMS = ["sensor"]
CONF_HOST = "host"
CONF_USERNAME = "username"
CONF_PASSWORD = "password"
DEFAULT_SCAN_INTERVAL = timedelta(seconds=60)
