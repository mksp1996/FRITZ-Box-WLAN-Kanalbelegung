# FRITZ!Box WLAN-Kanalbelegung

Home-Assistant-Integration zur Anzeige der WLAN-Kanalbelegung und Funkumgebung einer AVM FRITZ!Box. Die Integration liest die Daten lokal aus der FRITZ!OS-Weboberfläche und stellt sie als Home-Assistant-Sensoren bereit. Eine eigene Lovelace-Karte visualisiert die erkannten WLAN-Netze und AVM-Funkauslastungsdaten.

> **Hinweis:** Die Integration verwendet den nicht offiziell dokumentierten FRITZ!OS-Endpunkt `data.lua`. AVM kann dessen Antwortformat oder Verfügbarkeit mit einem FRITZ!OS-Update ändern. Die Unterstützung einzelner Datenfelder hängt außerdem vom Routermodell und der installierten FRITZ!OS-Version ab.

## Funktionen

- Anzeige des aktuell verwendeten WLAN-Kanals für 2,4 GHz, 5 GHz und – sofern von der FRITZ!Box geliefert – 6 GHz.
- Anzeige der Kanalbreite in MHz.
- Anzahl erkannter fremder WLAN-Netze pro Frequenzband.
- Sensoren zur Anzahl erkannter Netze je WLAN-Kanal, die bei neu gemeldeten Kanälen automatisch ergänzt werden.
- Auslesen der von FRITZ!OS gelieferten Airtime-Messreihen.
- Kanalempfehlung je Frequenzband auf Basis mehrerer Abrufe, Umgebungsindex (0–100 Punkte) und Hinweis auf anhaltend hohe AVM-Einzelwerte.
- Filterbare WLAN-Umgebungsliste pro Router und Frequenzband, getrennte Signalwertskalen, 2,4-GHz-Referenzmodell für mögliche Kanalüberlappungen und erweiterter Mesh-Vergleich.
- Einstellbare WLAN-Überwachung pro Router einschließlich Abfrageintervall, Warnschwelle, Messfenster, getrennten TX-/RX-Durchschnitts- und Spitzenwerten sowie optionalen Home-Assistant-Benachrichtigungen.
- Intelligente WLAN-Diagnose mit eigenem Diagnose-Sensor pro Frequenzband, Hinweisen zu Netzdichte, AVM-Einzelwerten, Kanalflags, 2,4-GHz-Referenzmodell, Mesh-Unterschieden und dokumentierten Kanalwechsel-Häufungen.
- WLAN-Langzeitanalyse je Router und Frequenzband über 24 Stunden oder sieben Tage: historische TX-/RX- und Umgebungsindex-Stundenmittel, Spitzenwerte, dokumentierte Kanalwechsel und automatische Zusammenfassung auf Grundlage der vorhandenen Recorder-Historie.
- Optionale WLAN-Automationsereignisse, bestätigte Kanalhinweise und auswählbare Meldebänder pro Router; keine zusätzlichen Routerabfragen.
- Visueller Lovelace-Karteneditor mit Router- und Frequenzband-Auswahl, kompaktem oder ausführlichem Layout, Sichtbarkeit einzelner Bereiche und bevorzugtem Verlaufszeitraum.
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
| WLAN Kanalempfehlung | Kandidat aus der gemeldeten Kanalliste nach mindestens drei gültigen Abrufen (nur Empfehlung) |
| WLAN Umgebungsindex | Netzwerkdichte des aktuellen Kanals als heuristischer Wert von 0 bis 100 Punkten, mit Langzeitstatistik |
| WLAN Auslastungshinweis | `Erhöht` nach mehreren hohen Abrufen, davor `Beobachtung`, sonst `Unter Schwelle` |
| WLAN Senden / Empfangen Durchschnitt | Separate TX-/RX-Mittelwerte im gleitenden Abruffenster in Prozent |
| WLAN Senden / Empfangen Spitzenwert | Separate TX-/RX-Maximalwerte im gleitenden Abruffenster in Prozent |
| WLAN Umgebung | Anzahl der als fremd erkannten Scan-Einträge; normalisierte Liste als Attribut |
| WLAN Stärkstes Fremdsignal | Größter interpretierbarer negativer Signalwert (dBm), sofern verfügbar |
| WLAN Diagnose | Nachvollziehbarer Status pro Frequenzband mit maschinenlesbaren Gründen und fehlenden Prüfdaten |

Zusätzliche Attribute enthalten – sofern von FRITZ!OS geliefert – unter anderem Kanalinformationen, erkannte Netzwerke, DFS-/Blockierungsinformationen, Messzeitpunkte sowie getrennte Sende- und Empfangswerte.

Die Kanal-Netze-Sensoren werden dynamisch erweitert: Meldet die FRITZ!Box nach einem erneuten Scan oder einer Konfigurationsänderung einen bisher nicht vorhandenen Kanal, legt die Integration dafür automatisch einen neuen Sensor an. Bereits angelegte Kanalsensoren werden bei vorübergehend fehlenden Kanälen nicht gelöscht; so bleiben ihre bisherigen Verlaufsdaten erhalten. Der Fremdnetz-Zähler wird bei jeder Aktualisierung aus der aktuellen Scanliste berechnet und benötigt keine einzelnen Sensoren pro erkanntem WLAN.

Nicht jedes Routermodell liefert Daten für alle Frequenzbänder oder Messwerte. Fehlende Werte können daher als **Nicht verfügbar** erscheinen und bedeuten nicht automatisch einen Fehler.

## WLAN-Analyse und Kanalempfehlung

Die Karte zeigt die Ergebnisse pro Router und Frequenzband oberhalb der bisherigen Diagramme an.

- **Kanalempfehlung:** berücksichtigt ausschließlich Kanäle, die FRITZ!OS meldet, für die eine gültige Netzanzahl vorliegt und die ausdrücklich nicht als blockiert gemeldet sind (`blocked: false`). Gemeldete Störungen (`interference: true`) schließen einen Kandidaten aus. Ein Kanal mit ausdrücklich nicht gemeldeter Störung wird gegenüber einem Kanal mit unbekanntem Störungsstatus bevorzugt. Anschließend entscheidet die niedrigere mittlere Netzanzahl innerhalb des Abruffensters. Ein Kandidat benötigt mindestens drei aufeinanderfolgende gültige Abrufe. Blockierte, gestörte oder verschwundene Kandidaten werden sofort ausgeschlossen und müssen später erneut Beobachtungen sammeln. Bei Gleichstand kann seit v0.11.0 der unten beschriebene gemittelte Nachbarkanalfaktor als zusätzlicher Vergleich dienen. Ansonsten wird der aktuelle Kanal bevorzugt; danach erhält ein ausdrücklich nicht als DFS gekennzeichneter Kanal Vorrang, anschließend die kleinere Kanalnummer. DFS- und unbekannte Störungsinformationen werden angezeigt. Fehlen geeignete Daten, bleibt die Empfehlung unbekannt.
- **Umgebungsindex:** berechnet aus der für den aktuellen Kanal gemeldeten Netzanzahl `n` nach `100 / (1 + n / 5)`. Bei null Netzen ergibt das 100 Punkte, bei fünf 50 Punkte, bei 15 25 Punkte. Der Skalierungsfaktor 5 ist eine bewusst gewählte Heuristik und keine physikalische Messgröße. Ein niedriger Wert zeigt viele gemeldete Netze an, nicht nachgewiesene Überlastung. Fehlt die Netzanzahl des aktuellen Kanals, wird kein Index ausgegeben.
- **Auslastungshinweis:** nutzt den letzten gültigen AVM-TX- oder RX-Einzelwert pro Abruf. Bei hohen Einzelwerten zeigt er zunächst `Beobachtung` an, bei der eingestellten Zahl aufeinanderfolgender hoher Abrufe `Erhöht`. Standard: 80 % und drei Abrufe. Ein niedriger Abruf unterbricht die Folge. Ohne gültige Messwerte oder bekannten aktuellen Kanal ist der Zustand unbekannt.
- **Durchschnitt und Spitzenwert:** je ein numerischer Sensor für TX- und RX-Durchschnitt sowie TX- und RX-Maximum der letzten gültigen Abrufe im konfigurierten Fenster. Diese Sensoren sind als Messwerte für Home-Assistant-Langzeitstatistiken klassifiziert. Sie beziehen sich auf abgefragte Einzelwerte, nicht alle Funkereignisse zwischen den Abfragen.

Die Beobachtungsfenster werden im Arbeitsspeicher gehalten. Neustart, Neuladen, fehlgeschlagene Abrufe und Kanalwechsel beginnen ein neues Fenster. Fehlende Kanal- bzw. Airtime-Daten verwerfen die jeweilige Teilhistorie. Die Home-Assistant-Recorder-Historie bestehender Sensoren bleibt davon unberührt. Wiederholt gelieferte AVM-Werte zählen als Abrufe; sie sind nicht zwangsläufig unabhängige Messungen. `Erhöht` bedeutet daher nicht nachgewiesene ununterbrochene Überlastung.

**Wichtig:** Die Hauptbewertung und der Umgebungsindex verwenden weiterhin die gemeldeten Netzanzahlen. Das ergänzende Referenzmodell ist keine reale Überlappungs- oder Störungsmessung. Gebündelte 40/80/160/320-MHz-Kanäle, Signalstärke als Bewertungskriterium, Durchsatz und regionale Kanalzulässigkeit werden nicht modelliert. Die genaue Bedeutung der AVM-Felder und der getrennten Airtime-Kurven hängt vom FRITZ!OS-Modell bzw. der Firmware ab und ist nicht vollständig verifiziert. Die Empfehlung ist eine Orientierung, kein Nachweis für eine bessere Verbindung. Prüfe den Kanal und die Kanalbreite in der FRITZ!Box-Oberfläche. Die Integration verändert **keine** Router- oder WLAN-Einstellungen.

## WLAN-Umgebung und Mesh-Vergleich (ab v0.11.0)

Öffne in der Lovelace-Karte unter dem gewünschten Frequenzband den Abschnitt **WLAN-Umgebung**. Dort erscheint die Liste der von dieser FRITZ!Box als fremd gemeldeten Scan-Einträge. Sie ist nach Kanal und Signalbereich filterbar und nach Kanal, Name, dBm oder Prozent sortierbar. Der Mesh-Vergleich oberhalb der Router zeigt pro Gerät die Anzahl der Scan-Einträge und den stärksten verfügbaren negativen Signalwert; diese Werte werden nicht über mehrere Mesh-Knoten aufsummiert, da derselbe Access Point mehrfach erkannt werden kann.

Die Scan-Liste stammt aus `scanlist` (innerhalb oder neben `environment.data`). Es werden nur Einträge ausgewertet, deren `isEnvNet` ausdrücklich wahr ist und deren `bandId` zum Frequenzband passt. Die Anzahl bezeichnet Scan-Einträge, nicht eindeutig deduplizierte Access Points. Fehlende/ungültige Listen bleiben unbekannt; eine gültige leere Liste liefert null Einträge. Unvollständig klassifizierbare Einträge und fehlende Kanalangaben werden als Teildaten behandelt.

Der aktuelle Parser nutzt vorsichtige Formatvarianten:
- SSID: `ssid`, `SSID`, `networkName`; ein separat gemeldeter `name` wird als Name, nicht als gesicherte SSID angezeigt.
- Kanal: `channel`, `primaryChannel`, `channelNumber`, `chan` als einzelne positive Kanalnummer. Kanalbreite wird nur aus eindeutigen MHz-Angaben akzeptiert.
- Signal: plausible negative Werte aus RSSI-/dBm-Feldern werden vorläufig als dBm interpretiert. Explizit bezeichnete Prozentwerte bleiben in Prozent. Positive RSSI-Werte ohne eindeutig bezeichnete Einheit werden nicht umgerechnet. Widersprüchliche gültige Aliaswerte bleiben unbekannt.

Die konkreten Feldnamen und Signaldefinitionen sind wegen des undokumentierten FRITZ!OS-Formats **noch nicht anhand echter Scan-Antworten verifiziert**. Ein fehlender Wert erscheint als Strich, nicht als 0 dBm. Der Signalfilter ab −70 dBm ist ein frei gewählter Orientierungsfilter, kein Störungs- oder Qualitätsgrenzwert.

### Referenzmodell für mögliche Kanalüberlappungen

Im 2,4-GHz-Band liegen die Kanalmitten der Kanäle 1–13 jeweils 5 MHz auseinander ([AVM-Handbuch, WLAN-Technik](https://avm.de/fileadmin/user_upload/DE/Handbuecher/FRITZ_Box/4020_man_de.pdf#page=81)). Die Karte zeigt für die von FRITZ!OS gemeldeten Kanäle zwei Balkenanteile: Scan-Einträge mit identischem Primärkanal und Einträge, deren Primärkanal bei idealisierten 20-MHz-Intervallen überlappen würde (Abstand 1–3 Kanäle). Unbekannte Kanäle und Kanal 14 sind vom Modell ausgeschlossen. Bei Teildaten zählt die Darstellung nur bekannte Kanäle. Das Modell bildet weder Funkmasken noch reale Kanalbreiten oder Störungen ab. Für 5/6 GHz wird kein Überlappungsmodell angezeigt.

Bei gleicher gemittelter Netzanzahl und gleichem Störungsstatus kann eine geringere gewichtete Anzahl überlappender Nachbarkanäle die Empfehlung beeinflussen. Die Gewichte betragen bei einem Kanal Abstand 0,75, bei zwei Kanälen 0,5 und bei drei Kanälen 0,25. Gleiche Primärkanäle werden in diesem Zusatzwert nicht erneut gezählt. Der Faktor wird über das vorhandene Abruffenster gemittelt und nur bei mindestens drei aufeinanderfolgenden geeigneten Abrufen aller verglichenen Kandidaten berücksichtigt. Voraussetzungen sind eine vollständige klassifizierbare Scan-Liste auf Kanälen 1–13 und explizit gemeldete 20 MHz für den aktuellen Kanal und jeden Fremdnetz-Eintrag. Bei fehlenden Angaben, breiteren Kanälen oder ungültigen/gesperrten Kandidaten greift die bisherige Empfehlungslogik, ohne fehlende Werte als null zu behandeln. Diese Heuristik ersetzt keine Funkmessung und führt keine Kanaländerung aus.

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

Ab v0.14.0 kann die Karte über **Dashboard bearbeiten → Karte hinzufügen → FRITZ!Box WLAN-Kanalbelegung** ausgewählt und direkt im visuellen Karteneditor eingerichtet werden. Für bestehende Karten steht der Editor nach einem Neuladen des Dashboards zur Verfügung.

Alternativ eine manuelle Karte hinzufügen und diesen YAML-Inhalt verwenden:

```yaml
type: custom:fritzbox-wlan-card
title: FRITZ!Box WLAN-Kanalbelegung
```

Die Karte erkennt die Router anhand der Attribute der Integration-Sensoren automatisch. Sie zeigt die verfügbaren Frequenzbänder, Kanalbelegung, Kanalbreite, Fremdnetze und – sofern vorhanden – Airtime-Messwerte. Sie zeigt zusätzlich Kanalempfehlung, Umgebungsindex, Auslastungshinweis, das gleitende TX-/RX-Fenster mit Durchschnitt und Spitze sowie die aufklappbare WLAN-Umgebungsliste an. Bei einem schmalen Dashboard passen sich die Spalten an die Kartenbreite an. Nach dem Update kann ein Neuladen des Browsers erforderlich sein.

### Karte individuell konfigurieren (ab v0.14.0)

Im Karteneditor lassen sich die Geräte, Frequenzbänder und Bereiche unabhängig für jede Karte einstellen. Das ermöglicht beispielsweise zwei Karten mit unterschiedlichen Routern oder eine kompakte Smartphone-Ansicht neben einer ausführlichen Diagnoseansicht. Die Optionen gehören zur Dashboard-Karte; sie ändern weder die Integrationseinstellungen noch die Routerkonfiguration.

| YAML-Option | Standard | Bedeutung |
|---|---|---|
| `title` | FRITZ!Box WLAN-Kanalbelegung | Kartentitel; leerer Text blendet ihn aus |
| `routers` | `null` | Alle automatisch erkannten Router; alternativ Liste der Routeradressen |
| `bands` | `[24ghz, 5ghz, 6ghz]` | Ausgewählte Frequenzbänder |
| `layout` | `compact` | `compact` = Live-Details zunächst eingeklappt; `detailed` = geöffnet, größere Mindestspaltenbreite |
| `show_diagnosis` | `true` | Diagnosebewertung und Übersicht |
| `show_report` | `true` | Kopierbarer Diagnosebericht |
| `show_mesh` | `true` | Mesh-Vergleich (auch im Diagnosebericht) |
| `show_analysis` | `true` | Umgebungsindex, Auslastungshinweis und gleitende Werte |
| `show_recommendations` | `true` | Kanalempfehlung und konkreter Alternativkanal in Diagnose und Bericht |
| `show_channel_chart` | `true` | Live-Kanaldiagramm |
| `show_airtime_chart` | `true` | Live-Airtime-Diagramm |
| `show_environment` | `true` | WLAN-Umgebungsliste und Referenzmodell |
| `show_history` | `true` | WLAN-Langzeitanalyse und geladene Verlaufsergebnisse im Bericht |
| `history_hours` | `24` | Bevorzugte Schaltfläche für den Verlauf (`24` oder `168` Stunden) |

Beispiel für eine kompakte Ansicht nur einer FRITZ!Box und zweier Frequenzbänder:

```yaml
type: custom:fritzbox-wlan-card
title: WLAN kompakt
routers:
  - fritz.box
bands:
  - 24ghz
  - 5ghz
layout: compact
show_mesh: false
show_report: false
show_environment: false
show_channel_chart: true
show_airtime_chart: false
history_hours: 168
```

Routeradressen entsprechen dem Attribut `router_host` (mit oder ohne HTTP(S)-Präfix und abschließenden Schrägstrichen). Der visuelle Editor zeigt automatisch die gefundenen Adressen an. Eine manuell ausgewählte, aktuell nicht gefundene Adresse bleibt erhalten; `routers: []` oder `bands: []` zeigt absichtlich keine Daten, statt unbemerkt auf alle Router oder Bänder zurückzufallen. `routers: null` aktiviert wieder die automatische Auswahl.

Die Filter gelten für alle dargestellten Bereiche und Verlaufsabfragen der Karte. Die Sichtbarkeitsschalter sind reine Anzeigeoptionen, keine Sicherheits- oder Entitätsfilter für Home Assistant. Der Diagnosebericht kann trotz ausgeblendeter Live-Diagramme weiterhin deren verfügbare numerische Kennwerte enthalten. Der Standardzeitraum hebt die bevorzugte Lade-Schaltfläche hervor; die Recorder-Abfrage startet erst durch Anklicken. Das Ausblenden des Verlaufs oder eine Änderung des Gerätes-/Bandumfangs verwirft den temporären Verlaufscache. Schmale Karten passen ihre Spalten an die Kartenbreite an und Diagramme können horizontal gescrollt werden.

Bestehende Karten, die nur `type` und `title` enthalten, behalten alle bisherigen Bereiche und die kompakte Standardansicht. Bestehende Entitäts-IDs, Überwachungsoptionen und Recorder-Daten bleiben unverändert.

## Verlaufsdiagramme

Die Integration stellt die von FRITZ!OS gelieferten Sende- und Empfangswerte jetzt als **eigene numerische Sensoren** bereit. Home Assistant kann deren Zustände dadurch im Verlauf speichern und in Diagrammen darstellen. Die Sensoren werden standardmäßig alle 60 Sekunden aktualisiert, sofern die FRITZ!Box Messwerte liefert; das Intervall ist pro Router einstellbar.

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

Der Umgebungsindex ist ebenfalls als Messwert (`measurement`) mit der Einheit Punkte klassifiziert. Füge die Umgebungsindex-Sensoren über die Entitätssuche zu einer Verlaufs- oder Statistikdiagramm-Karte hinzu, um Änderungen der gemeldeten Netzdichte über längere Zeiträume zu vergleichen. Die TX-/RX-Durchschnitts- und Spitzenwertsensoren können ebenfalls zu Verlaufs- oder Statistikdiagrammen hinzugefügt werden. Kanalempfehlung und Auslastungshinweis können im normalen Zustandsverlauf verwendet werden. Historische Daten werden erst nach dem Anlegen der neuen Sensoren gesammelt; frühere Werte werden nicht rekonstruiert.

**Hinweis:** Die getrennten TX- und RX-Kurven werden unabhängig dargestellt. Der bisherige kombinierte Sensor bleibt aus Kompatibilitätsgründen bestehen und sollte bis zur Prüfung der AVM-Messwertdefinition nicht als präzise Gesamtkanalbelegung interpretiert werden.
## Individuelle WLAN-Überwachung (ab v0.10.0)

Öffne **Einstellungen → Geräte & Dienste → FRITZ!Box WLAN-Kanalbelegung → Konfigurieren** beim gewünschten Router. Die Einstellungen gelten pro Integrationseintrag; Zugangsdaten und bestehende Entitäts-IDs bleiben erhalten.

| Einstellung | Standard | Bereich |
|---|---:|---|
| Aktualisierungsintervall | 60 Sekunden | 30–600 Sekunden |
| Warnschwelle je TX-/RX-Einzelwert | 80 % | 1–100 % |
| Erhöhte Abrufe in Folge | 3 | 1–10 |
| Gleitendes Messfenster | 10 Abrufe | 3–30 |
| Home-Assistant-Benachrichtigungen bei erhöhten AVM-Einzelwerten | Aus | An/Aus |
| Bestätigungsabrufe für neue Hinweise und Entwarnungen | 2 | 1–10 |
| Benachrichtigung bei blockiertem Kanal oder gemeldeter Störung | Aus | An/Aus |
| Ereignisse für WLAN-Automationen | Aus | An/Aus |
| Meldungen für 2,4 / 5 / 6 GHz | Jeweils an | Je Band an/aus |

Nach dem Speichern wird der Eintrag neu geladen und die Beobachtungen beginnen erneut. Bei 60 Sekunden Intervall ist eine Empfehlung frühestens beim dritten gültigen Abruf möglich (etwa zwei Minuten nach dem ersten). Längere Intervalle schonen die FRITZ!Box; die tatsächliche Abfragezeit kann abweichen.

### Benachrichtigungen

Wenn aktiviert, wird für jeden Router und jedes ausgewählte Frequenzband einmal pro Warnphase eine dauerhafte Benachrichtigung in der Home-Assistant-Oberfläche erstellt. Bei Unterschreiten der Schwelle, fehlenden Daten oder Entladen des Eintrags wird dieselbe Benachrichtigung entfernt. Manuelles Wegklicken erzeugt während derselben Warnphase keine neue Nachricht. Es werden keine Push-Nachrichten an Mobilgeräte verschickt; hierfür kann eine eigene Automation auf den Zustand `Erhöht` des Auslastungshinweis-Sensors reagieren.

Der Auslastungshinweis behält seine bisherige Entitäts-ID. Seit v0.10.0 setzt er standardmäßig mehrere hohe Abrufe voraus; um das Verhalten von v0.9.0 wiederherzustellen, stelle die erforderliche Abrufzahl auf 1. Kanalempfehlungen benötigen immer drei geeignete Abrufe.

## Erweiterte Benachrichtigungen und Automationen (ab v0.15.0)

In den Integrationsoptionen lassen sich pro Router die Meldebänder (2,4 / 5 / 6 GHz), zusätzliche Kanalhinweise und Automationsereignisse getrennt aktivieren. Neue Kanalhinweise und Ereignisse sind standardmäßig aus; vorhandene Einstellungen bleiben erhalten. Die Meldebänder steuern beide Arten dauerhafter Benachrichtigungen und die neuen Ereignisse, nicht Sensoren oder Diagramme.

- **Kanalhinweis:** Eine separate dauerhafte Home-Assistant-Benachrichtigung entsteht, wenn FRITZ!OS beim aktuellen Kanal in der eingestellten Zahl aufeinanderfolgender Abrufe eine Blockierung oder Störung meldet. Erst ebenso viele Abrufe mit beiden Flags ausdrücklich `false` beenden den Hinweis. Ein unbekanntes Flag ist keine Entwarnung. Der Hinweis beschreibt die zuletzt bestätigte Beobachtung; er bleibt bei Datenlücken bestehen und wird beim Entladen entfernt.
- **Automationsereignis:** Wenn aktiviert, veröffentlicht die Integration `fritzbox_wlan_channels_alert` auf dem lokalen Home-Assistant-Ereignisbus. Die Zustandsautomaten sind pro Eintrag, Frequenzband und Meldungsart unabhängig. Während einer bestätigten Episode wird nur ein Startereignis ausgelöst; die Entwarnung benötigt mehrere gültige Abrufe. Manuelles Wegklicken eines dauerhaften Kanalhinweises erzeugt keine neue Meldung in derselben Episode. Die bisherige Airtime-Benachrichtigung behält ihre eigene Logik (sofortiges Entfernen bei Unterschreiten der Schwelle oder fehlenden Daten).
- **Datenlücken:** Ein zuvor beobachtetes Frequenzband meldet fehlende Kanalinformation erst nach der Bestätigungszahl fehlender Abrufe und die Wiederverfügbarkeit nach derselben Zahl gültiger Kanalangaben. Ein nie gemeldetes Band (z. B. 6 GHz bei einem älteren Gerät) erzeugt keine Ausfallmeldung. Ein Datenereignis betrifft nur die Verfügbarkeit des aktuellen Kanals, nicht sämtliche Telemetrie oder die Internetverbindung.

| `kind` | `phase` | Bedeutung |
|---|---|---|
| `high_airtime` | `started` / `resolved` | Bestehender bestätigter Auslastungshinweis / bestätigte TX- und RX-Einzelwerte unter Schwelle |
| `channel_flags` | `started` / `resolved` | Gemeldete Blockierung oder Störung / beide Flags bestätigt falsch |
| `channel_data` | `unavailable` / `restored` | Kanalinformation eines zuvor beobachteten Bands fehlt / ist wieder verfügbar |

Jedes Ereignis enthält `entry_id`, `router_name`, `frequency_band` (`24ghz`, `5ghz`, `6ghz`), `band_label`, `kind`, `phase`, `channel`, `blocked`, `interference`, `airtime_warning` und `threshold_percent`. Unbekannte Messdaten sind `null`. Weder Zugangsdaten noch SSIDs, MAC-Adressen oder rohe Scanlisten werden in den Ereignissen übertragen. Die Ereignisdaten beziehen sich auf den auslösenden Abruf, der Sensorzustand kann während der Aktualisierung noch den vorherigen Abruf zeigen.

### Beispielautomation: WLAN-Störung auf 5 GHz

Aktiviere zuerst die Automationsereignisse beim betreffenden Router. In **Entwicklerwerkzeuge → Ereignisse** kannst du auf `fritzbox_wlan_channels_alert` lauschen und die Daten (einschließlich der `entry_id`) kontrollieren. Die folgende YAML-Automation schreibt eine lokale Meldung ins Logbuch:

```yaml
alias: WLAN – bestätigter Kanalhinweis auf 5 GHz
triggers:
  - trigger: event
    event_type: fritzbox_wlan_channels_alert
    event_data:
      kind: channel_flags
      phase: started
      frequency_band: 5ghz
actions:
  - action: logbook.log
    data:
      name: WLAN-Kanalhinweis
      message: >-
        {{ trigger.event.data.router_name }}:
        gemeldete Kanalblockierung oder Störung auf Kanal
        {{ trigger.event.data.channel }}
mode: queued
```

Optional kann unter `event_data` zusätzlich nach einer konkreten `entry_id` gefiltert werden. Für Entwarnungen oder Datenlücken dieselbe Struktur mit den entsprechenden Werten aus der Tabelle verwenden. Mobile Push-Mitteilungen können als eigene Aktion konfiguriert werden, werden aber nicht automatisch eingerichtet. Siehe auch [Home Assistant – Event-Trigger](https://www.home-assistant.io/triggers/event/).

Die Episoden werden nur im Arbeitsspeicher gehalten: Nach einem Neustart oder Neuladen startet die Bestätigung neu; bereits bestehende Probleme können erneut gemeldet werden. Eine fehlgeschlagene Messung unterbricht Bestätigungsfolgen und löst keine Entwarnung aus. Nach Wiederverfügbarkeit sind neue gültige Beobachtungen nötig. Die Integration nimmt keine WLAN-Kanaländerungen vor und erstellt selbst keine Automationen. Die Ereignisse sind Hinweise auf gemeldete Felder, keine Garantie für Funkqualität.

## WLAN-Langzeitanalyse (ab v0.12.0)

Wähle in der Lovelace-Karte beim gewünschten Router und Frequenzband unter **WLAN-Langzeitanalyse** die Schaltfläche **24 Stunden** oder **7 Tage**. Erst dann fragt die Karte den Home-Assistant-Verlauf der vorhandenen TX-, RX-, Umgebungsindex- und Kanal-Sensoren ab. Erneutes Auswählen aktualisiert die Ansicht. Keine neue Datenbank, keine externen Dienste, keine zusätzlichen Routerabfragen und keine neuen Sensoren sind erforderlich.

- Die beiden Diagramme zeigen getrennte, zeitgewichtete Stundenmittel der AVM-Einzelwerte TX und RX sowie des heuristischen Umgebungsindex (0–100 Punkte). Sie stellen keine kombinierte Kanalbelegung und keine gemessene Verbindungsqualität dar.
- Die Zusammenfassung zeigt je Messreihe den Durchschnitt, den höchsten gespeicherten gültigen Zustand und den Anteil des Zeitraums mit gültigem Recorder-Zustand. Bis zu drei unterschiedliche Stunden mit den höchsten verfügbaren TX- oder RX-Stundenmitteln werden mit Zeitangabe angezeigt (nur volle Stundenabschnitte mit mindestens 50 % gültiger Zustandsdauer).
- Kanalwechsel werden zwischen aufeinanderfolgenden gültigen, unterschiedlichen Kanalzuständen gezählt. Der Anfangszustand wird nicht als Wechsel gezählt; nach einem unbekannten oder nicht verfügbaren Zustand wird kein Wechsel über die Lücke hinweg angenommen. Die letzten zehn dokumentierten Wechsel erscheinen mit Zeit und Kanalnummer.
- Zeitfenster sind rollierende 24 bzw. 168 Stunden; Stundenabschnitte orientieren sich an UTC, Zeitangaben an der Home-Assistant-Zeitzone (Browser-Zeitzone als Ersatz). Das verhindert doppelte oder fehlende Stundenabschnitte bei Sommerzeitwechseln. Teilstunden an den Rändern können angezeigt werden, zählen aber nicht zum Vergleich des höchsten vollen Stundenmittels.

Voraussetzung ist die aktivierte Home-Assistant-Integration **History** samt **Recorder**, ausreichende Aufbewahrungszeit und die Aufzeichnung der betreffenden Entitäten. Die Karte nutzt die komprimierte History-WebSocket-Schnittstelle mit ausschließlich diesen Entitäts-IDs und ohne Attribute. Sie kann bereits vorhandene Verlaufsdaten nutzen. Ohne verfügbare Historie, nach der Datenbereinigung oder bei ausgeschlossenen Entitäten können einzelne Reihen oder Zeitabschnitte fehlen. Ein Historienfehler beeinträchtigt die übrigen Live-Funktionen nicht.

Die Auswertung betrachtet den jeweils gespeicherten Zustandswert bis zur nächsten Zustandsänderung. Unbekannte bzw. nicht verfügbare Zustände und Zeit vor dem ersten verfügbaren Zustand werden nicht als null gewertet; Diagrammabschnitte benötigen mindestens 50 % gültige Zustandsdauer. Fehlende Aufzeichnungen ohne entsprechenden Zustandswechsel (etwa bei einem Recorder-Ausfall) können nicht zuverlässig erkannt werden. Die Zustandsdauer bedeutet daher **keine lückenlose Messabdeckung**. Die Analyse nutzt die gespeicherte Rohhistorie für maximal sieben Tage, nicht die unbegrenzt aufbewahrten Home-Assistant-Langzeitstatistiken. Das bisherige Sensorverhalten und die Routereinstellungen bleiben unverändert.

## Intelligente WLAN-Diagnose (ab v0.13.0)

Die Karte zeigt oben eine Zusammenfassung der Diagnosezustände aller erkannten Router und Frequenzbänder. Jeder Router erhält pro Frequenzband einen zusätzlichen Diagnose-Sensor mit den Zuständen:

| Zustand | Bedeutung |
|---|---|
| Auffällig | FRITZ!OS meldet den aktuell verwendeten Kanal ausdrücklich als blockiert bzw. gestört oder der konfigurierbare Auslastungshinweis steht auf „Erhöht“. |
| Beobachten | Mindestens ein Prüfhinweis: aktuelle erhöhte AVM-Einzelwerte vor Erreichen der Warnphase, gleitender TX-/RX-Mittelwert mindestens auf der Warnschwelle trotz niedrigeren letzten Abrufs, hohe gemeldete Netzdichte oder möglicher Nachbarkanaleffekt im Referenzmodell. |
| Unauffällig | Keine Auffälligkeit in den bewerteten **Kernindikatoren** und alle Kernprüfungen möglich: aktueller Kanal, Netzanzahl, ausdrückliche Blockierungs- und Störungsflags sowie mindestens drei gültige Airtime-Abrufe. Das ist kein Nachweis einer störungsfreien WLAN-Verbindung. |
| Nicht bewertbar | Keine positive Auffälligkeit auswertbar, aber mindestens eine Kernprüfung fehlt oder das Band wird nicht gemeldet. Bei fehlgeschlagenem Routerabruf kann der Sensor nicht verfügbar sein. |

Auffälligkeiten haben Vorrang vor fehlenden Angaben; diese werden dennoch getrennt aufgeführt. Die sensorischen Gründe (`diagnosis_reasons`) und fehlenden Prüfungen (`diagnosis_missing`) sind als stabile Codes in den Entitätsattributen enthalten. Die Diagnose wird bei vorhandenem Routerabruf exakt einmal je Band gebildet und enthält keine SSIDs oder MAC-Adressen. Vorhandene Sensor-IDs und Warnoptionen bleiben erhalten.

Die Prüfregeln sind bewusst nachvollziehbar und konservativ:

- **Netzdichte:** ab 10 gemeldeten Netzen auf dem aktuell verwendeten Kanal. Dies ist eine feste Heuristik, keine physikalische Überlastungsgrenze.
- **Nachbarkanäle:** nur bei einem vollständigen, anwendbaren 2,4-GHz-20-MHz-Referenzmodell (Kanäle 1–13); Hinweis ab einem gewichteten Nachbarkanalfaktor von 3. Fehlende Angaben oder andere Kanalbreiten werden nicht als null Überlappung interpretiert. Das Modell bleibt optional für die Kernbewertung.
- **AVM-Einzelwerte:** aktuelle Warnphase nach den individuellen Einstellungen; zusätzlich wird bei mindestens drei gültigen Abrufen ein noch erhöhter gleitender Mittelwert nach Unterschreiten der Schwelle beobachtet. Der Warnhinweis und die vorhandenen Benachrichtigungsregeln bleiben unverändert.
- **Kanalempfehlung:** eine andere bereits ermittelte Empfehlung wird als Prüfoption gezeigt, inklusive unbekannter DFS-/Störungsflags. Kein automatischer Wechsel und kein Nachweis einer besseren Verbindung.
- **Mesh:** je Frequenzband werden Unterschiede ab 30 Indexpunkten bzw. 30 Prozentpunkten zwischen mindestens zwei vergleichbaren Routern ausgewiesen. TX/RX-Mittelwerte werden nur bei identischem Abrufintervall, Fenster und Zahl gültiger Abrufe (mindestens drei) verglichen. Jeder Wert beschreibt den eigenen aktiven Kanal; die Abrufe sind nicht garantiert synchron. Keine Rangfolge der Mesh- oder Verbindungsqualität.
- **Historische Häufung:** nach manuellem Laden von 24 Stunden oder sieben Tagen wird ein Hinweis ab drei dokumentierten Kanalwechseln in einem rollierenden 24-Stunden-Fenster angezeigt. Bei unzureichender gültiger Zustandsdauer (<50 %) und ohne Häufung bleibt der Verlauf nicht bewertbar. Unbekannte Zustände werden nicht überbrückt. Ein Wechsel kann eine normale automatische oder DFS-bedingte Anpassung sein. Die historische Auswertung verändert den aktuellen Diagnose-Sensor nicht.

Die Karte zeigt verständliche Prüfhinweise und behält alle bisherigen Live-Diagramme, WLAN-Umgebungslisten und Langzeitprotokolle bei. Der Abschnitt **Live-Messwerte und WLAN-Umgebung** ist standardmäßig eingeklappt. Über **Diagnosebericht anzeigen** lässt sich ein Textbericht mit verfügbaren aktuellen Indikatoren, Mesh-Vergleichen und bereits geladenen Verläufen kopieren. Der Bericht enthält Routeradressen, aber keine SSID-Liste; Routeradressen vor öffentlichem Teilen prüfen. Es erfolgen keine zusätzlichen Routerabfragen und keine automatischen Änderungen an der FRITZ!Box.

**Grenzen:** FRITZ!OS-Felder und AVM-Einzelwerte sind weiterhin nur vorläufig interpretiert. Die Diagnose beurteilt dokumentierte Indikatoren, nicht Durchsatz, Latenz, Paketverlust, Funkabdeckung, Mesh-Backhaul oder reale Verbindungsqualität. Die genannten Schwellen für Netzanzahl, Überlappung, Mesh-Differenz und historische Wechsel sind feste Prüfhilfen, keine normierten Grenzwerte.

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

Die neue normalisierte Scan-Liste enthält keine MAC-Adressen. SSIDs und eventuell identifizierende gemeldete Namen sind dennoch in den Live-Entitätsattributen sichtbar; bestehende Rohdatenattribute bleiben aus Kompatibilitätsgründen erhalten. Ab v0.11.0 sind detaillierte Netzwerkliste- und Überlappungsattribute ausdrücklich von der Recorder-Aufzeichnung ausgeschlossen; numerische Sensorwerte bleiben für Verlauf und Statistik erhalten. Bereits früher aufgezeichnete Daten werden nicht gelöscht. Teile keine unbereinigten Scan-Daten, Screenshots oder Home-Assistant-Exporte öffentlich.

Die Zugangsdaten werden als Daten des Home-Assistant-Konfigurationseintrags gespeichert. Verwende ein eigenes FRITZ!Box-Benutzerkonto mit den benötigten, möglichst eingeschränkten Berechtigungen. Teile keine Konfigurationsdateien oder Protokolle, die Zugangsdaten oder Session-IDs enthalten.

## Entwicklung und Tests

Die Python-Regressionstests für die Bewertungslogik, Diagnose und Scan-Normalisierung laufen mit synthetischen Testdaten ohne Home-Assistant-Installation:

```sh
python -m unittest discover -s tests -v
node --test tests/test_card.cjs
```

Der JavaScript-Test prüft die Karte mit simulierten Zuständen und History-WebSocket-Antworten (kein Browser-/Home-Assistant-Systemtest). Beide Tests sowie Syntax- und Strukturprüfungen laufen im GitHub-Actions-Workflow. Ein Praxistest der Scan-Feldzuordnung, des Optionsdialogs, der Benachrichtigungen und der Messwerte an echter FRITZ!Box-Hardware mit Home Assistant bleibt erforderlich. Die Tests simulieren Abrufe, Benachrichtigungsaktionen und Sensorzustände und benötigen keine Home-Assistant-Installation.

## Entwicklung und Fehler melden

Fehler, Vorschläge und Funktionswünsche bitte über [GitHub Issues](https://github.com/mksp1996/FRITZ-Box-WLAN-Kanalbelegung/issues) melden. Hilfreich sind dabei die Home-Assistant-Version, das FRITZ!Box-Modell, die FRITZ!OS-Version und relevante, bereinigte Protokolle.
