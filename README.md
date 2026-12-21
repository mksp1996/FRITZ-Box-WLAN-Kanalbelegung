# FRITZ!Box WLAN-Kanalbelegung

Home-Assistant-Integration zur Anzeige der WLAN-Kanalbelegung und Funkumgebung einer AVM FRITZ!Box. Die Integration liest die Daten lokal aus der FRITZ!OS-Weboberfläche und stellt sie als Home-Assistant-Sensoren bereit. Eine eigene Lovelace-Karte visualisiert die erkannten WLAN-Netze und AVM-Funkauslastungsdaten.

> **Hinweis:** Die Integration verwendet den nicht offiziell dokumentierten FRITZ!OS-Endpunkt `data.lua`. AVM kann dessen Antwortformat oder Verfügbarkeit mit einem FRITZ!OS-Update ändern. Die Unterstützung einzelner Datenfelder hängt außerdem vom Routermodell und der installierten FRITZ!OS-Version ab.

## Funktionen

- Anzeige des aktuell verwendeten WLAN-Kanals für 2,4 GHz, 5 GHz und – sofern von der FRITZ!Box geliefert – 6 GHz.
- Anzeige der Kanalbreite in MHz.
- Anzahl erkannter fremder WLAN-Netze pro Frequenzband.
- Sensoren zur Anzahl erkannter Netze je WLAN-Kanal, die bei neu gemeldeten Kanälen automatisch ergänzt werden.
- Auslesen der von FRITZ!OS gelieferten Airtime-Messreihen.
- Kanalempfehlung je Frequenzband, Umgebungsindex (0–100 Punkte) und Hinweis auf hohe AVM-Einzelwerte.
- Eigene Lovelace-Karte mit Kanaldiagrammen, Messkurven und Vergleich der eingerichteten FRITZ!Box-/Mesh-Knoten; die Spalten passen sich der verfügbaren Kartenbreite an.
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
| WLAN Funkauslastung | Bisheriger kombinierter Wert aus den AVM-Airtime-Kurven (vorläufig) |
| WLAN Funkauslastung Senden | Separater TX-Messwert in Prozent, mit Verlauf |
| WLAN Funkauslastung Empfangen | Separater RX-Messwert in Prozent, mit Verlauf |
| Kanal-Netze | Anzahl der von AVM auf diesem einzelnen Kanal erkannten Access Points |
| WLAN Kanalempfehlung | Kandidat aus der gemeldeten Kanalliste (nur Empfehlung) |
| WLAN Umgebungsindex | Netzwerkdichte des aktuellen Kanals als heuristischer Wert von 0 bis 100 Punkten, mit Langzeitstatistik |
| WLAN Auslastungshinweis | `Erhöht`, wenn der letzte gültige TX- oder RX-Einzelwert mindestens 80 % beträgt, sonst `Unter Schwelle` |

Zusätzliche Attribute enthalten – sofern von FRITZ!OS geliefert – unter anderem Kanalinformationen, erkannte Netzwerke, DFS-/Blockierungsinformationen, Messzeitpunkte sowie getrennte Sende- und Empfangswerte.

Die Kanal-Netze-Sensoren werden dynamisch erweitert: Meldet die FRITZ!Box nach einem erneuten Scan oder einer Konfigurationsänderung einen bisher nicht vorhandenen Kanal, legt die Integration dafür automatisch einen neuen Sensor an. Bereits angelegte Kanalsensoren werden bei vorübergehend fehlenden Kanälen nicht gelöscht; so bleiben ihre bisherigen Verlaufsdaten erhalten. Der Fremdnetz-Zähler wird bei jeder Aktualisierung aus der aktuellen Scanliste berechnet und benötigt keine einzelnen Sensoren pro erkanntem WLAN.

Nicht jedes Routermodell liefert Daten für alle Frequenzbänder oder Messwerte. Fehlende Werte können daher als **Nicht verfügbar** erscheinen und bedeuten nicht automatisch einen Fehler.

## WLAN-Analyse und Kanalempfehlung (ab v0.9.0)

Pro Router und Frequenzband gibt es drei zusätzliche Sensoren. Die Karte zeigt die Ergebnisse oberhalb der bisherigen Diagramme an.

- **Kanalempfehlung:** berücksichtigt ausschließlich Kanäle, die FRITZ!OS meldet, für die eine gültige Netzanzahl vorliegt und die ausdrücklich nicht als blockiert gemeldet sind (`blocked: false`). Gemeldete Störungen (`interference: true`) schließen einen Kandidaten aus. Ein explizit störungsfreier Kanal wird gegenüber einem Kanal mit unbekanntem Störungsstatus bevorzugt. Anschließend entscheidet die niedrigere Netzanzahl. Bei Gleichstand wird der aktuelle Kanal bevorzugt; ansonsten erhält ein ausdrücklich nicht als DFS gekennzeichneter Kanal Vorrang, danach die kleinere Kanalnummer. DFS- und unbekannte Störungsinformationen werden angezeigt. Fehlen geeignete Daten, bleibt die Empfehlung unbekannt.
- **Umgebungsindex:** berechnet aus der für den aktuellen Kanal gemeldeten Netzanzahl `n` nach `100 / (1 + n / 5)`. Bei null Netzen ergibt das 100 Punkte, bei fünf 50 Punkte, bei 15 25 Punkte. Der Skalierungsfaktor 5 ist eine bewusst gewählte Heuristik und keine physikalische Messgröße. Ein niedriger Wert zeigt viele gemeldete Netze an, nicht nachgewiesene Überlastung. Fehlt die Netzanzahl des aktuellen Kanals, wird kein Index ausgegeben.
- **Auslastungshinweis:** nutzt den letzten gültigen AVM-TX- oder RX-Einzelwert. Ab 80 % zeigt er `Erhöht` an. Das ist eine feste, vorläufige Warnschwelle, keine Messung der gesamten Kanalauslastung. Ohne gültige Messwerte ist der Zustand unbekannt. Für Benachrichtigungen kann in Home Assistant eine eigene Automation mit dem Zustandswechsel dieses Sensors zu `Erhöht` eingerichtet werden; die Integration versendet selbst keine Benachrichtigungen.

**Wichtig:** Die Bewertung verwendet die gemeldeten Netzanzahlen unverändert. Sie modelliert weder überlappende Nachbarkanäle noch gebündelte 40/80/160/320-MHz-Kanalbreiten, Signalstärke, Durchsatz oder regionale Kanalzulässigkeit. Die genaue Bedeutung der AVM-Felder und der getrennten Airtime-Kurven hängt vom FRITZ!OS-Modell bzw. der Firmware ab und ist nicht vollständig verifiziert. Die Empfehlung ist eine Orientierung, kein Nachweis für eine bessere Verbindung. Prüfe den Kanal und die Kanalbreite in der FRITZ!Box-Oberfläche. Die Integration verändert **keine** Router- oder WLAN-Einstellungen.

## Diagnose und Datenqualität

Zusätzlich zu den WLAN-Messwerten stellt die Integration Diagnose-Entitäten bereit:

- **FRITZ!Box Verbindungsstatus:** zeigt an, ob die letzte Datenabfrage erfolgreich war.
- **Letzte erfolgreiche Aktualisierung:** Zeitstempel der letzten vollständig erfolgreichen Aktualisierung.
- **Ungültige Kanaleinträge:** zählt fehlerhafte oder nicht numerische Kanalangaben in der zuletzt empfangenen Antwort.

Die normalen Messsensoren werden bei fehlgeschlagenen Aktualisierungen von Home Assistant als nicht verfügbar markiert. Der Diagnose-Verbindungsstatus und der Zeitstempel bleiben dagegen lesbar, damit ein Abrufproblem erkennbar ist. Ein einzelner fehlender Messwert wird nicht als Verbindungsfehler gewertet.

Die Lovelace-Karte zeigt den zuletzt bekannten Verbindungsstatus ebenfalls am Routerkopf an. Bei einer fehlgeschlagenen Abfrage bleiben zuletzt empfangene Messdaten im Coordinator zwischengespeichert; sie dürfen daher nicht als frisch interpretiert werden.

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

Die Karte erkennt die Router anhand der Attribute der Integration-Sensoren automatisch. Sie zeigt die verfügbaren Frequenzbänder, Kanalbelegung, Kanalbreite, Fremdnetze und – sofern vorhanden – Airtime-Messwerte. Ab v0.9.0 zeigt sie zusätzlich die Kanalempfehlung, den Umgebungsindex und den Auslastungshinweis an. Bei einem schmalen Dashboard passen sich die Spalten an die Kartenbreite an. Nach dem Update kann ein Neuladen des Browsers erforderlich sein.

## Verlaufsdiagramme

Die Integration stellt die von FRITZ!OS gelieferten Sende- und Empfangswerte jetzt als **eigene numerische Sensoren** bereit. Home Assistant kann deren Zustände dadurch im Verlauf speichern und in Diagrammen darstellen. Die Sensoren werden im 60-Sekunden-Takt aktualisiert, sofern die FRITZ!Box Messwerte liefert.

### Verlaufskarte im Dashboard

Füge eine **Verlaufsdiagramm-Karte** hinzu und wähle die beiden neuen Sensoren für das gewünschte Frequenzband aus. Alternativ kannst du YAML verwenden. Ersetze die Beispiel-Entity-IDs durch die tatsächlichen IDs aus **Einstellungen → Geräte & Dienste → Entitäten**:

```yaml
type: history-graph
title: WLAN-Auslastung 2,4 GHz
hours_to_show: 24
refresh_interval: 60
entities:
  - entity: sensor.fritz_box_wlan_2_4_ghz_funkauslastung_senden
    name: Senden
  - entity: sensor.fritz_box_wlan_2_4_ghz_funkauslastung_empfangen
    name: Empfangen
```

Du kannst die gleiche Karte für 5 GHz und 6 GHz anlegen. In der UI-Kartenbearbeitung lassen sich die tatsächlichen Sensoren bequem über die Entitätssuche auswählen.

### Langzeitverlauf

Die Verlaufsdiagramm-Karte verwendet die von Home Assistant aufgezeichneten Zustände. Für längere Zeiträume (Wochen/Monate) müssen die Sensoren Langzeitstatistiken unterstützen und die Recorder-/Statistikdatenbank muss aktiv sein. Die neuen TX-/RX-Sensoren sind als Messwerte (`measurement`) klassifiziert. Prüfe nach dem Update unter **Entwicklerwerkzeuge → Statistik**, ob Home Assistant für die neuen Sensoren Statistiken erzeugt.

Der neue Umgebungsindex ist ebenfalls als Messwert (`measurement`) mit der Einheit Punkte klassifiziert. Füge die Umgebungsindex-Sensoren über die Entitätssuche zu einer Verlaufs- oder Statistikdiagramm-Karte hinzu, um Änderungen der gemeldeten Netzdichte über längere Zeiträume zu vergleichen. Der Kanalempfehlungs- und Auslastungshinweis-Sensor kann im normalen Zustandsverlauf verwendet werden. Historische Daten werden erst nach dem Anlegen der neuen Sensoren gesammelt; frühere Werte werden nicht rekonstruiert.

**Hinweis:** Die getrennten TX- und RX-Kurven werden unabhängig dargestellt. Der bisherige kombinierte Sensor bleibt aus Kompatibilitätsgründen bestehen und sollte bis zur Prüfung der AVM-Messwertdefinition nicht als präzise Gesamtkanalbelegung interpretiert werden.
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

## Entwicklung und Tests

Die Python-Regressionstests für die Bewertungslogik laufen ohne Home-Assistant-Installation:

```sh
python -m unittest discover -s tests -v
node --test tests/test_card.cjs
```

Der JavaScript-Test prüft die Karte mit simulierten Zuständen (kein Browser-/Home-Assistant-Systemtest). Beide Tests sowie Syntax- und Strukturprüfungen laufen im GitHub-Actions-Workflow. Ein Praxistest an echter FRITZ!Box-Hardware mit Home Assistant bleibt erforderlich.

## Entwicklung und Fehler melden

Fehler, Vorschläge und Funktionswünsche bitte über [GitHub Issues](https://github.com/mksp1996/FRITZ-Box-WLAN-Kanalbelegung/issues) melden. Hilfreich sind dabei die Home-Assistant-Version, das FRITZ!Box-Modell, die FRITZ!OS-Version und relevante, bereinigte Protokolle.
