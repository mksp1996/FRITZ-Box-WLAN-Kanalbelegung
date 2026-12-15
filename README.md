# FRITZ!Box WLAN-Kanalbelegung

Home-Assistant-Integration zur Anzeige der WLAN-Kanalbelegung und Funkumgebung einer AVM FRITZ!Box. Die Integration liest die Daten lokal aus der FRITZ!OS-Weboberfläche und stellt sie als Home-Assistant-Sensoren bereit. Eine eigene Lovelace-Karte visualisiert die erkannten WLAN-Netze und AVM-Funkauslastungsdaten.

> **Hinweis:** Die Integration verwendet den nicht offiziell dokumentierten FRITZ!OS-Endpunkt `data.lua`. AVM kann dessen Antwortformat oder Verfügbarkeit mit einem FRITZ!OS-Update ändern. Die Unterstützung einzelner Datenfelder hängt außerdem vom Routermodell und der installierten FRITZ!OS-Version ab.

## Funktionen

- Anzeige des aktuell verwendeten WLAN-Kanals für 2,4 GHz, 5 GHz und – sofern von der FRITZ!Box geliefert – 6 GHz.
- Anzeige der Kanalbreite in MHz.
- Anzahl erkannter fremder WLAN-Netze pro Frequenzband.
- Sensoren zur Anzahl erkannter Netze je WLAN-Kanal.
- Auslesen der von FRITZ!OS gelieferten Airtime-Messreihen.
- Eigene Lovelace-Karte mit Kanaldiagrammen, Messkurven und Vergleich der eingerichteten FRITZ!Box-/Mesh-Knoten.
- Lokale Abfrage im Heimnetz; keine externe Cloud-Verbindung ist für den Datenabruf vorgesehen.

## Voraussetzungen

- Home Assistant mit Unterstützung für Custom Integrations.
- Eine lokal erreichbare AVM FRITZ!Box bzw. ein kompatibler FRITZ!OS-Router.
- Ein FRITZ!Box-Benutzerkonto mit ausreichenden Rechten für den Zugriff auf die Routerinformationen.
- Netzwerkzugriff von Home Assistant auf die FRITZ!Box (standardmäßig über `http://fritz.box`).

Die Integration nutzt die FRITZ!OS-Anmeldung über `login_sid.lua`. Je nach FRITZ!OS-Version und Konfiguration kann ein Benutzername erforderlich sein.

## Installation über HACS

1. HACS in Home Assistant öffnen.
2. Unter **Integrationen** das Menü oben rechts öffnen.
3. **Benutzerdefinierte Repositories** auswählen.
4. Diese Repository-Adresse eintragen: `https://github.com/mksp1996/FRITZ-Box-WLAN-Kanalbelegung`
5. Als Kategorie **Integration** auswählen und hinzufügen.
6. Nach **FRITZ!Box WLAN-Kanalbelegung** suchen und installieren.
7. Home Assistant neu starten.

Falls HACS eine Version nicht installieren kann, prüfe, ob ein passender GitHub-Release mit derselben Versionsnummer wie in `custom_components/fritzbox_wlan_channels/manifest.json` veröffentlicht wurde.

## Integration einrichten

1. In Home Assistant **Einstellungen → Geräte & Dienste** öffnen.
2. **Integration hinzufügen** auswählen.
3. Nach **FRITZ!Box WLAN-Kanalbelegung** suchen.
4. Routeradresse, Benutzernamen und Kennwort eingeben.
   - Routeradresse: beispielsweise `fritz.box` oder `http://192.168.178.1`.
   - Benutzername: abhängig von der FRITZ!Box-Konfiguration; falls nicht benötigt, leer lassen.
   - Kennwort: Kennwort des FRITZ!Box-Benutzers.
5. Einrichtung abschließen.

Für mehrere separat erreichbare FRITZ!Boxen oder Mesh-Knoten kann jeweils ein eigener Integrationseintrag eingerichtet werden. Jeder Eintrag wird anhand der Routeradresse eindeutig erkannt.

## Sensoren

Für jedes vom Router unterstützte Frequenzband werden folgende Sensorarten angelegt:

| Sensor | Bedeutung |
|---|---|
| WLAN Kanal | Aktuell verwendeter Kanal |
| WLAN Kanalbreite | Kanalbreite in MHz |
| WLAN Fremdnetze | Anzahl erkannter fremder WLAN-Netze |
| WLAN Funkauslastung | Letzter aus den AVM-Airtime-Kurven berechneter Wert |
| Kanal-Netze | Anzahl der von AVM auf diesem einzelnen Kanal erkannten Access Points |

Zusätzliche Attribute enthalten – sofern von FRITZ!OS geliefert – unter anderem Kanalinformationen, erkannte Netzwerke, DFS-/Blockierungsinformationen, Messzeitpunkte sowie getrennte Sende- und Empfangswerte.

Nicht jedes Routermodell liefert Daten für alle Frequenzbänder oder Messwerte. Fehlende Werte können daher als **Nicht verfügbar** erscheinen und bedeuten nicht automatisch einen Fehler.

## Eigene Lovelace-Karte

Die Integration stellt die JavaScript-Datei der Karte unter folgender URL bereit:

```text
/fritzbox_wlan_channels/fritzbox-wlan-card.js
```

### Ressource hinzufügen

1. In Home Assistant das Dashboard öffnen.
2. **Dashboard bearbeiten → Ressourcen** auswählen (je nach Dashboard-Version über das Menü oben rechts).
3. Eine Ressource mit der URL `/fritzbox_wlan_channels/fritzbox-wlan-card.js` hinzufügen.
4. Ressourcentyp **JavaScript-Modul** auswählen.
5. Speichern und das Dashboard neu laden.

Die Ressource steht zur Verfügung, sobald die Integration geladen wurde.

### Karte hinzufügen

Eine manuelle Karte hinzufügen und diesen YAML-Inhalt verwenden:

```yaml
type: custom:fritzbox-wlan-card
title: FRITZ!Box WLAN-Kanalbelegung
```

Die Karte erkennt die Router anhand der Attribute der Integration-Sensoren automatisch. Sie zeigt die verfügbaren Frequenzbänder, Kanalbelegung, Kanalbreite, Fremdnetze und – sofern vorhanden – Airtime-Messwerte.

## Aktualisierungsintervall

Die Integration fragt die FRITZ!Box derzeit standardmäßig alle 60 Sekunden ab. Der Wert ist fest in der Integration hinterlegt.

## Fehlerbehebung

### Anmeldung schlägt fehl

- Benutzername und Kennwort in der FRITZ!Box prüfen.
- Prüfen, ob der verwendete FRITZ!Box-Benutzer Zugriff auf die benötigten Informationen hat.
- Routeradresse und Erreichbarkeit aus dem Home-Assistant-Netzwerk prüfen.

### Es werden keine oder nur wenige Sensorwerte angezeigt

- Prüfen, ob die FRITZ!Box die WLAN-Kanalinformationen in ihrer Oberfläche anzeigt.
- Prüfen, ob das betreffende Frequenzband vom Router unterstützt und aktiviert ist.
- Beachten, dass FRITZ!OS je nach Modell und Version unterschiedliche Daten liefern kann.

### Die Lovelace-Karte wird nicht gefunden

- Prüfen, ob die Integration erfolgreich geladen wurde.
- Prüfen, ob die Ressource mit exakt dieser URL als JavaScript-Modul eingetragen ist: `/fritzbox_wlan_channels/fritzbox-wlan-card.js`.
- Dashboard und Browser neu laden.

### Protokolle prüfen

Bei Problemen unter **Einstellungen → System → Protokolle** nach Einträgen mit `fritzbox_wlan_channels` suchen. Für eine Fehlermeldung bitte Home-Assistant-Version, FRITZ!Box-Modell, FRITZ!OS-Version und den relevanten Logauszug angeben. Kennwörter und andere Zugangsdaten niemals veröffentlichen.

## Datenschutz und Sicherheit

Die Zugangsdaten werden als Daten des Home-Assistant-Konfigurationseintrags gespeichert. Verwende ein eigenes FRITZ!Box-Benutzerkonto mit den benötigten, möglichst eingeschränkten Berechtigungen. Teile keine Konfigurationsdateien oder Protokolle, die Zugangsdaten oder Session-IDs enthalten.

## Entwicklung und Fehler melden

Fehler, Vorschläge und Funktionswünsche bitte über [GitHub Issues](https://github.com/mksp1996/FRITZ-Box-WLAN-Kanalbelegung/issues) melden. Hilfreich sind dabei die Home-Assistant-Version, das FRITZ!Box-Modell, die FRITZ!OS-Version und relevante, bereinigte Protokolle.
