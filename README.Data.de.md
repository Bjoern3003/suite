# Datenordner der OpenKNX Suite

[English](README.Data.en.md) · **Deutsch**

Wofür: Aufbau des Datenordners aller Werkzeuge der Suite (Editor, Devices, Virtual, gemeinsame Daten) – wo welche Datei liegt und wer sie schreibt, in Entwicklung, Desktop und Docker. Anforderung: [ARB-28](docs/shared/anforderungen/datenordner-gliederung.md).

## Wurzel

Alle Werkzeuge der Suite arbeiten in **einer** Wurzel `<S>` mit demselben Aufbau. Alle Pfade bildet allein `src/shared/repo/data-layout.mjs`
(`suiteRoot`, `dataLayout`, `projectLayout`); es gibt keine Umgebungsvariable für den Ort.

| Umgebung | Wurzel `<S>` |
|---|---|
| Desktop (Windows) | `%LOCALAPPDATA%\OpenKNX\Suite` |
| Desktop (Linux / macOS) | `$XDG_DATA_HOME/OpenKNX/Suite` bzw. `~/.local/share/OpenKNX/Suite` / `~/Library/Application Support/OpenKNX/Suite` |
| Docker | `/data` – das Volume bestimmt den Ort |
| Entwicklung | `<Repo>/data` (gitignored) |

Ein anderer Ort wird dem Programm als Startparameter `--data <ordner>` (auch `--data=<ordner>`) übergeben; Tests und Entwicklerwerkzeuge
nutzen ihn. Im Desktop liegt alles in `<S>`, auch Fenster, Logs und das Profil des eingebauten Browsers, jeweils im Bereich des Programms.
Den Ordner nicht in OneDrive, Dropbox o. Ä. legen (Sync-Clients sperren Dateien).

Kein Ordner und keine Datei im Datenordner beginnt mit einem Punkt. Endungen wie `.json`, `.tmp`, `.bak.json` sind davon nicht betroffen.

## Aufbau

```
<S>/
├── version.json                Datenformat und Version der Suite, die es gesetzt hat
├── shared/                     gemeinsam für alle Werkzeuge
│   ├── catalog/                globaler Katalog
│   │   ├── catalog.json        Index (+ catalog.bak.json)
│   │   ├── products/           Produktdateien (knxprod)
│   │   ├── state/              Gerätezustände der Katalog-Geräte
│   │   └── online/             Zwischenspeicher des Online-Katalogs (neu ladbar)
│   ├── master/                 knx_master je Schema (Zwischenspeicher von Editor und Virtual, neu ladbar; ohne Internet von Hand ablegbar, siehe unten)
│   ├── icons/vendor/           Herstellersymbole (Zwischenspeicher, neu ladbar)
│   ├── connections.json        manuelle Verbindungsliste für Editor und Devices (+ connections.bak.json, kurzzeitig connections.lock)
│   ├── language.json           die eine Spracheinstellung „Bevorzugte Sprache“ für Editor, Virtual und Devices (BED-29; + language.bak.json)
│   └── keyring.knxkeys         gemeinsamer Schlüsselbund (Tunnel-Zugänge fremder Schnittstellen, Backbone Key; optional mit Passwort; + keyring.bak.knxkeys, kurzzeitig keyring.lock; beschädigt: keyring.damaged-<Zeitstempel>.knxkeys)
├── editor/
│   ├── projects/<id>/          ein Ordner je Projekt (siehe „Projektordner“)
│   ├── settings.json           Einstellungen samt eigener Suchordner (+ settings.bak.json)
│   ├── view.json               Ansicht der Oberfläche (Spalten, Größen, Reiter, Suchverläufe …; ARB-41; + view.json.bak)
│   ├── secure-access.json      Altbestand der Zugangsdaten gesicherter IP-Schnittstellen (nur gelesen, nie mehr geschrieben)
│   ├── interface-apdu.json     zuletzt gemessene maximale APDU-Länge je Schnittstelle (kleiner Merker, jederzeit neu messbar; PRG-1.38)
│   ├── routing-secure.json     Altbestand (frühere Projektwahl für gesichertes Routing) – wird nicht mehr gelesen und bleibt liegen
│   ├── work/uploads/           nur während eines Imports: hochgeladene Dateien, je Upload mit zufälligem Schlüssel verschlüsselt, danach gelöscht
│   ├── work/exports/           fertige Exporte bis zur Abholung (ebenso verschlüsselt, danach gelöscht)
│   ├── cache/models/           Zwischenspeicher der abgeleiteten Applikationsmodelle (neu erzeugbar, in den Einstellungen leerbar)
│   ├── logs/                   editor.log (Desktop), telegram.log
│   └── desktop/                nur Desktop-Programm
│       ├── browser/            Profil des eingebauten Browsers
│       └── window.json, view.json   Fenster; view.json = alter Stand der Ansicht (einmal nach editor/view.json übernommen, nie verändert)
├── devices/
│   ├── devices.json            verwaltete Geräte (+ devices.bak.json)
│   ├── catalog/                Toolbox-Katalog von go.openknx.de (applications.json, releases.json, jeweils mit .bak.json; assets/)
│   ├── files/                  freigegebener Ordner des Dateimanagers im Netzbetrieb (lokale Dateien)
│   ├── settings.json           Einstellungen samt gewähltem Editor-Projekt (Feld editorProject; + settings.bak.json)
│   ├── view.json               Ansicht der Oberfläche (ARB-41; + view.json.bak)
│   ├── logs/                   devices.log (Desktop)
│   └── desktop/                nur Desktop-Programm: browser/, window.json; view.json = alter Stand der Ansicht (einmal übernommen, nie verändert)
├── suite/                      OpenKNX Suite (Programm selbst)
│   └── update-check.json       Zwischenspeicher des Update-Hinweises (Zeitpunkt der letzten Prüfung, ETag des Release-Feeds, gefundene Tags, letzter Fehlercode; UPD-1; neu ladbar)
└── virtual/
    ├── states/                 Anlagen samt Zustand, eine XML-Datei je Anlage
    │   ├── default.xml         Standard-Anlage
    │   ├── <name>.xml          weitere Anlagen, Wahl per --state <name>
    │   └── <name>.products/    eingelesene knxprods der Anlage (VIR-57): <sha8>-<Name>.knxprod byte-gleich + index.json (Zwischenspeicher)
    ├── settings.json           Einstellungen von Virtual (Sprache, Netzwerkkarte)
    ├── logs/                   virtual.log (Desktop)
    └── desktop/                nur Desktop-Programm: browser/, window.json, view.json
```

Nicht im Datenordner liegen: Ergebnisse der Virtual-Testläufe (`tests/results/virtual-test/`, gitignored), Vorschau-Seiten (Scratchpad) und die
Beispiele des Viewers (`build/viewer-examples/`).

## Dateien je Bereich

| Bereich | Datei / Ordner | Inhalt | Schreibt |
|---|---|---|---|
| (Wurzel) | `version.json` | `{ "format": <Zahl>, "version": "<Version der Suite>" }`: das Datenformat des Ordners (heute 1) und zur Anzeige die Version, die es gesetzt hat. Jedes Programm prüft die Datei beim Start, bevor es etwas am Ordner liest oder ändert: ein größeres Datenformat als das eigene beendet den Start mit einer Meldung (Ordner, Version), ohne etwas zu ändern; fehlt die Datei, hat sie ungültigen Inhalt oder ein kleineres Datenformat, schreibt das Programm sein eigenes; lässt sie sich nicht lesen (z. B. kurz gesperrt), schreibt es nichts und startet trotzdem; bei gleichem Datenformat bleibt sie unverändert, auch bei anderer Version. Die Zahl steigt nur, wenn eine ältere Version die neuen Daten nicht mehr lesen kann (ARB-59) | alle Programme |
| `shared/catalog/` | `catalog.json`, `products/`, `state/` | globaler Katalog: Index, hochgeladene knxprod unverändert, gespeicherte Einstellungen je Gerätedefinition | Editor |
| `shared/catalog/online/` | `markets.json`, `state.json`, `index-<Markt>.json` | Online-Katalog, jederzeit neu ladbar | Editor |
| `shared/master/` | `project-<v>.xml` (+ `.json`) | offizielle Stammdaten je Schema, bei Bedarf geladen, nie verändert; von Hand ablegbar (siehe „Ohne Internet“) | Editor, Virtual |
| `suite/` | `update-check.json` | Zwischenspeicher des Update-Hinweises (UPD-1): Zeitpunkt der letzten erfolgreichen Prüfung und des letzten Versuchs, ETag des Release-Feeds, die Tags des Feeds, bestätigte Releases (`found`), nicht fertige Tags (`absent`), letzter Fehlercode; nur im ausgelieferten Programm, jederzeit löschbar (dann wird neu geprüft) | Suite |
| `shared/icons/vendor/` | `M<nnnn>.png` | Herstellersymbole der ETS6 | Editor |
| `shared/` | `connections.json` | manuelle KNXnet/IP-Verbindungen, aktive Wahl, eigene Wahl je Monitor, Maximale APDU-Länge `apduMax` (GEB-16: 0 = unbegrenzt, 15–254, Vorgabe 239; fehlt sie, gilt `apduLimit239` aus `editor/settings.json`) | Editor, Devices |
| `shared/` | `keyring.knxkeys` | gemeinsamer Schlüsselbund im Format der ETS6: Tunnel-Zugänge fremder Secure-Schnittstellen, Backbone Key; optional mit Passwort; leeres Passwort = ohne Passwort (+ `keyring.bak.knxkeys` mit demselben Passwort, kurzzeitig `keyring.lock`, beschädigte Datei wird als `keyring.damaged-<YYYYMMDD-HHMMSS>.knxkeys` beiseitegelegt; Schreiben wie bei `connections.json`, Lesen nach Änderung neu) | Editor, Devices |
| `editor/` | `settings.json` | Einstellungen (Sprache, Zeichensatz, Sicherungen, Diagnose, Telegramm-Protokoll, `searchFolders` …) | Editor |
| `editor/` | `secure-access.json` | Altbestand der Zugangsdaten gesicherter Schnittstellen (nur gelesen). Eine alte `routing-secure.json` (frühere Projektwahl für gesichertes Routing) wird nicht mehr gelesen und bleibt liegen | Editor |
| `editor/` | `interface-apdu.json` | zuletzt gemessene maximale APDU-Länge je KNXnet/IP-Schnittstelle (PRG-1.38): `{ format: 1, entries: { "sn:<Seriennummer>" und "ep:tunnel:<ip>:<port>": { apdu, via: "feature"\|"mgmt", at, serial? } } }` (je Schnittstelle zwei Einträge, `serial` nur beim `ep:`-Eintrag); gilt nur, wenn die Schnittstelle bei der Abfrage nicht antwortet; höchstens 128 Einträge; eine fehlende oder beschädigte Datei wird still ignoriert | Editor |
| `editor/cache/models/` | `<Hash>.<Marke>.mdl` (kurzzeitig `….mdl.<Prozess>-<Zufall>.tmp`) | abgeleitete Applikationsmodelle (v8-Serialisierung, gzip) der Produktdateien aus Projekten **ohne Passwort** (aus Projekten mit Passwort wird weder gelesen noch abgelegt); `<Hash>` = SHA-1 der Produktdatei, `<Marke>` = Format, V8-Version, Prüfsumme der Parser-Quellen und `READER_VERSION` – Dateien einer anderen Marke gelten nicht und verschwinden nach einem Tag ohne Nutzung. Obergrenze 512 MiB für alle Dateien zusammen (`OPENKNX_MODEL_DISK_MB`; andere Marken zuerst, dann ältester zuerst), jederzeit neu erzeugbar; Einstellungen → Allgemein → „Zwischenspeicher“ leert sie (ARB-40) | Editor |
| `editor/logs/` | `telegram.log` (+ `.1`), `editor.log` | Telegramm-Protokoll; Programm-Log des Desktop-Programms | Editor |
| `devices/` | `devices.json` | verwaltete Geräte; ist die Datei beschädigt, wird sie beiseitegelegt und die Sicherung geladen | Devices |
| `editor/`, `devices/` | `view.json` | Ansicht der Oberfläche auf dem Server (ARB-41): `{ format: 1, entries: { "openknx.…": Text }, adopted? }`, `adopted` = die einmalige Übernahme aus dem Browser bzw. aus `desktop/view.json` ist erfolgt; Sicherung `view.json.bak`, unlesbare Datei → `view.json.defekt` | Editor, Devices |
| `devices/` | `settings.json` | Einstellungen; das gewählte Editor-Projekt (nur die Id) | Devices |
| `devices/catalog/` | `applications.json`, `releases.json`, `assets/` | Zwischenspeicher des Toolbox-Katalogs | Devices |
| `devices/files/` | beliebige Dateien | der einzige Ordner, den der Dateimanager im Netzbetrieb lokal freigibt | Devices (und Nutzer) |
| `virtual/states/` | `<name>.xml` | Topologie, Geräte, Koppler, Ports und Zustand der Anlage in einer Datei | Virtual |
| `virtual/states/` | `<name>.products/` | eingelesene knxprods der Anlage: `<sha8>-<Name>.knxprod` unverändert (der Ordner ist die Liste), `index.json` nur als Zwischenspeicher (Produkte, Analyse; neu erzeugbar) | Virtual |
| `virtual/` | `settings.json` | Einstellungen (Sprache, Netzwerkkarte); gelten für jede Anlage | Virtual |
| `<programm>/desktop/` | `browser/`, `window.json`, `view.json` | Profil des eingebauten Browsers, Fensterlage und Zoom; `view.json` (Ansicht der Oberfläche) nur noch bei Virtual, bei Editor und Devices ist es der alte Stand, der beim ersten Start einmal nach `<S>/<werkzeug>/view.json` übernommen und nie verändert oder gelöscht wird (ARB-41.7) | das Desktop-Programm |

Devices liest die Projekte des Editors nur lesend aus `<S>/editor/projects/` und schreibt nie dorthin.

## Projektordner (`editor/projects/<id>/`)

Es gibt jede Projekt-Id nur einmal, darum gehören Sicherungen und Archiv in den Projektordner. Die Projekt-XML des `.knxproj` ist der Stand des Projekts.

| Pfad | Inhalt |
|---|---|
| `knxproj/` | Rohdaten des Projekts: `project/` (XML, Anhänge), `outer/`, `import.json` (Herkunft, Bericht, Verzeichnis; macht den Ordner zum Projekt), ggf. `encrypted/` |
| `catalog.json`, `catalog/<pid>.knxprod` | Projektkatalog: Index und Kopien der Produktdateien |
| `view/<gerät>.json` | Ansichtszustand je Gerät (Seite, aufgeklappte Knoten, Sprache) |
| `summary.json`, `manage.json`, `cover.jpg` | Eckdaten für die Projektliste, Verwaltung über Projekte (archiviert), Projektbild |
| `vault.json` | nur bei verschlüsselten Projekten: Verfahren, Salt, Prüfwert |
| `cache/` | abgeleitete Struktur, Verknüpfungen, Geräteauszüge und der Auszug der ETS-Apps aus den Anhängen; jederzeit neu erzeugbar, in keinem Sicherungsstand |
| `checkpoints/` | automatische Sicherungsstände |
| `backups/` | Sicherungen des Projekts (normale .knxproj-Exporte, manuell und täglich automatisch, mit Index); hieß bis 2026-11-11 `archive/`, wird beim ersten Zugriff umbenannt |
| `work/` | nur während eines Vorgangs: `rekey/`, `restore/`, `upgrade/` (Passwort ändern, Zurücksetzen, Schema anheben) |

`checkpoints/`, `backups/`, `work/` und `cache/` gehören zu keinem Sicherungsstand: Sicherungsstände kopieren sie nicht mit, Wiederherstellen und
Überschreiben lassen `backups/` stehen, Duplizieren übernimmt sie nicht. Ein laufender Import baut seinen Zwischenordner `editor/projects/import.<zufall>/` auf
und benennt ihn am Ende um; liegengebliebene Zwischenordner (und Reste in `work/uploads/`) räumt der nächste Start auf. Einzelheiten zu jeder Datei: [docs/editor/betrieb/datenordner.md](docs/editor/betrieb/datenordner.md).

## Ohne Internet (`shared/master/`)

Editor und Virtual laden die offizielle `knx_master.xml` je Schema bei Bedarf von `https://update.knx.org/data/XML/project-<v>/knx_master.xml`. Wer kein Internet hat, lädt die Datei
anderswo von dieser Adresse und lädt sie in den Einstellungen unter „KNX-Master“ hoch (Editor und Virtual) – oder legt sie als `shared/master/project-<v>.xml` im Datenordner ab; die zugehörige `project-<v>.json` schreibt das Programm selbst.
Ersetzt man die `.xml` von Hand, während die alte `.json` noch daneben liegt, gilt die neue Datei, sobald sie die Prüfung besteht (die `.json` wird neu geschrieben). Eine ungültige Datei löscht das Programm nicht – es meldet den Grund (nur wenn die `.json` bezeugt, dass das Programm genau diese Bytes geschrieben hat und sie trotzdem beschädigt sind, wird sie verworfen und neu geladen). Eine von Hand abgelegte Datei wird einmal vollständig auf Wohlgeformtheit geprüft; eine von Hand abgelegte **ältere** Version gilt – sie umgeht die Versionsregel bewusst.
Die Box „KNX-Master“ lädt außerdem von update.knx.org (auch erneut) und lässt Dateien herunterladen und entfernen (Laden ersetzt nur bei gleicher oder höherer Version im Internet); beim Hochladen und beim Einlesen einer knxprod oder .knxproj wird nur ein neuerer Master übernommen. Ein Master mit `MasterData@Version` 0 (Master der Testgeräte) ist kein öffentlicher Master und kommt nie in den Zwischenspeicher.

## Gemeinsame Verbindungen (`shared/connections.json`)

Editor und Devices nutzen dieselbe manuelle Verbindungsliste, auch wenn mehrere gleichzeitig laufen:
- **die letzte Speicherung gewinnt** – kein Zähler, keine Konfliktbehandlung in der Oberfläche; bearbeiten kann man in allen Programmen gleichzeitig;
- **Schreibsperre nur für den Schreibvorgang:** `connections.lock` besteht nur für die Millisekunden des Schreibens, damit nie zwei Programme gleichzeitig in die Datei
  schreiben; eine verwaiste Sperre (Absturz) verfällt nach kurzer Zeit;
- jede Speicherung liest die Datei unmittelbar vorher frisch, trägt nur die geänderte Angabe ein und schreibt atomar (temporäre Datei, umbenennen);
  der Stand davor bleibt als `connections.bak.json`;
- jede Abfrage der Oberfläche liest die Datei frisch: die Verbindungsauswahl (Editor, Devices) und die Karte „Eigene Tunnel“ des Editors fragen im Takt von 3 s nach und zeigen eine Änderung
  eines anderen Programms einfach als aktualisierte Liste – ohne Neuladen, ohne Hinweis, wie neu gefundene Schnittstellen der Suche; ein offenes Bearbeitungsformular bleibt unberührt (ARB-28.12).
  Virtual nutzt die Datei nicht: es wählt keine Verbindung, sondern stellt nur eigene Schnittstellen bereit. `watch()` der Ablage meldet fremde Änderungen dem Server (für künftige Ereignisse).

## Startparameter

- `--data <ordner>`: Wurzel `<S>` (Editor, Devices, Virtual); Standard je Umgebung laut Tabelle oben.
- `--state <name>` (nur Virtual): Anlage `<S>/virtual/states/<name>.xml`, Standard `default.xml`; eine fehlende Datei entsteht beim ersten Start als leere Anlage,
  so liegen mehrere Anlagen nebeneinander. Eine Anlagendatei an beliebigem Ort nennt `--config <datei>`; die Einstellungen bleiben in `<S>/virtual/settings.json`.
