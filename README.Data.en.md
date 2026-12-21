# Data folder of the OpenKNX Suite

**English** · [Deutsch](README.Data.de.md)

Purpose: layout of the data folder of all tools in the suite (Editor, Devices, Virtual, shared data) – which file is where and who writes it, in development, desktop and Docker. Requirement: [ARB-28](docs/shared/anforderungen/datenordner-gliederung.md).

## Root

All tools of the suite work in **one** root `<S>` with the same layout. All paths are built solely by `src/shared/repo/data-layout.mjs`
(`suiteRoot`, `dataLayout`, `projectLayout`); there is no environment variable for the location.

| Environment | Root `<S>` |
|---|---|
| Desktop (Windows) | `%LOCALAPPDATA%\OpenKNX\Suite` |
| Desktop (Linux / macOS) | `$XDG_DATA_HOME/OpenKNX/Suite` or `~/.local/share/OpenKNX/Suite` / `~/Library/Application Support/OpenKNX/Suite` |
| Docker | `/data` – the volume determines the location |
| Development | `<Repo>/data` (gitignored) |

A different location is passed to the program as the start parameter `--data <folder>` (also `--data=<folder>`); tests and developer tools
use it. In the desktop program everything lives in `<S>`, including windows, logs and the profile of the built-in browser, each in the area of its program.
Do not put the folder in OneDrive, Dropbox or the like (sync clients lock files).

No folder and no file in the data folder starts with a dot. Extensions such as `.json`, `.tmp`, `.bak.json` are not affected.

## Layout

```
<S>/
├── version.json                data format and version of the Suite that set it
├── shared/                     shared by all tools
│   ├── catalog/                global catalog
│   │   ├── catalog.json        index (+ catalog.bak.json)
│   │   ├── products/           product files (knxprod)
│   │   ├── state/              device states of the catalog devices
│   │   └── online/             cache of the online catalog (can be reloaded)
│   ├── master/                 knx_master per schema (cache of Editor and Virtual, can be reloaded; can be placed by hand without internet, see below)
│   ├── icons/vendor/           manufacturer icons (cache, can be reloaded)
│   ├── connections.json        manual connection list for Editor and Devices (+ connections.bak.json, briefly connections.lock)
│   ├── language.json           the one language setting "Preferred language" for Editor, Virtual and Devices (BED-29; + language.bak.json)
│   └── keyring.knxkeys         shared keyring (tunnel accesses of third-party interfaces, backbone key; optionally with password; + keyring.bak.knxkeys, briefly keyring.lock; damaged: keyring.damaged-<timestamp>.knxkeys)
├── editor/
│   ├── projects/<id>/          one folder per project (see "Project folder")
│   ├── settings.json           settings including own search folders (+ settings.bak.json)
│   ├── view.json               view of the user interface (columns, sizes, tabs, search histories …; ARB-41; + view.json.bak)
│   ├── secure-access.json      legacy credentials of secured IP interfaces (read only, never written again)
│   ├── interface-apdu.json     last measured maximum APDU length per interface (small note, can be measured again at any time; PRG-1.38)
│   ├── routing-secure.json     legacy (former project choice for secure routing) – no longer read and left in place
│   ├── work/uploads/           only during an import: uploaded files, each upload encrypted with a random key, deleted afterwards
│   ├── work/exports/           finished exports until pickup (also encrypted, deleted afterwards)
│   ├── cache/models/           cache of the derived application models (can be recreated, can be emptied in the settings)
│   ├── logs/                   editor.log (desktop), telegram.log
│   └── desktop/                desktop program only
│       ├── browser/            profile of the built-in browser
│       └── window.json, view.json   window; view.json = old state of the view (adopted once into editor/view.json, never changed)
├── devices/
│   ├── devices.json            managed devices (+ devices.bak.json)
│   ├── catalog/                toolbox catalog from go.openknx.de (applications.json, releases.json, each with .bak.json; assets/)
│   ├── files/                  shared folder of the file manager in network mode (local files)
│   ├── settings.json           settings including the chosen Editor project (field editorProject; + settings.bak.json)
│   ├── view.json               view of the user interface (ARB-41; + view.json.bak)
│   ├── logs/                   devices.log (desktop)
│   └── desktop/                desktop program only: browser/, window.json; view.json = old state of the view (adopted once, never changed)
├── suite/                      OpenKNX Suite (the program itself)
│   └── update-check.json       cache of the update notice (time of the last check, ETag of the release feed, tags found, last error code; UPD-1; can be reloaded)
└── virtual/
    ├── states/                 installations including state, one XML file per installation
    │   ├── default.xml         default installation
    │   ├── <name>.xml          further installations, chosen with --state <name>
    │   └── <name>.products/    imported knxprods of the installation (VIR-57): <sha8>-<name>.knxprod byte-identical + index.json (cache)
    ├── settings.json           Virtual settings (language, network card)
    ├── logs/                   virtual.log (desktop)
    └── desktop/                desktop program only: browser/, window.json, view.json
```

Not in the data folder: results of the Virtual test runs (`tests/results/virtual-test/`, gitignored), preview pages (scratchpad) and the
Viewer examples (`build/viewer-examples/`).

## Files by area

| Area | File / folder | Content | Written by |
|---|---|---|---|
| (root) | `version.json` | `{ "format": <number>, "version": "<Suite version>" }`: the data format of the folder (currently 1) and, for display, the version that set it. Every program checks the file at start, before it reads or changes anything in the folder: a data format larger than its own ends the start with a message (folder, version) without changing anything; if the file is missing, has invalid content or a smaller data format, the program writes its own; if it cannot be read (e.g. briefly locked), it writes nothing and starts anyway; with the same data format it stays unchanged, even for another version. The number only rises when an older version can no longer read the new data (ARB-59) | all programs |
| `shared/catalog/` | `catalog.json`, `products/`, `state/` | global catalog: index, uploaded knxprod unchanged, saved settings per device definition | Editor |
| `shared/catalog/online/` | `markets.json`, `state.json`, `index-<market>.json` | online catalog, can be reloaded at any time | Editor |
| `shared/master/` | `project-<v>.xml` (+ `.json`) | official master data per schema, loaded on demand, never changed; can be placed by hand (see "Without internet") | Editor, Virtual |
| `suite/` | `update-check.json` | cache of the update notice (UPD-1): time of the last successful check and of the last attempt, ETag of the release feed, the feed tags, confirmed releases (`found`), unfinished tags (`absent`), last error code; only in the delivered program, can be deleted at any time (a new check follows) | Suite |
| `shared/icons/vendor/` | `M<nnnn>.png` | manufacturer icons of ETS6 | Editor |
| `shared/` | `connections.json` | manual KNXnet/IP connections, active choice, own choice per monitor, maximum APDU length `apduMax` (GEB-16: 0 = unlimited, 15–254, default 239; if missing, `apduLimit239` from `editor/settings.json` applies) | Editor, Devices |
| `shared/` | `keyring.knxkeys` | shared keyring in the ETS6 format: tunnel accesses of third-party secure interfaces, backbone key; optionally with password; empty password = no password (+ `keyring.bak.knxkeys` with the same password, briefly `keyring.lock`, a damaged file is set aside as `keyring.damaged-<YYYYMMDD-HHMMSS>.knxkeys`; writing as with `connections.json`, reading anew after a change) | Editor, Devices |
| `editor/` | `settings.json` | settings (language, character set, backups, diagnostics, telegram log, `searchFolders` …) | Editor |
| `editor/` | `secure-access.json` | legacy credentials of secured interfaces (read only). An old `routing-secure.json` (former project choice for secure routing) is no longer read and left in place | Editor |
| `editor/` | `interface-apdu.json` | last measured maximum APDU length per KNXnet/IP interface (PRG-1.38): `{ format: 1, entries: { "sn:<serial number>" and "ep:tunnel:<ip>:<port>": { apdu, via: "feature"\|"mgmt", at, serial? } } }` (two entries per interface, `serial` only in the `ep:` entry); only used when the interface does not answer the query; at most 128 entries; a missing or damaged file is silently ignored | Editor |
| `editor/cache/models/` | `<hash>.<stamp>.mdl` (briefly `….mdl.<process>-<random>.tmp`) | derived application models (v8 serialization, gzip) of the product files from projects **without a password** (from projects with a password nothing is read or stored); `<hash>` = SHA-1 of the product file, `<stamp>` = format, V8 version, checksum of the parser sources and `READER_VERSION` – files of a different stamp do not count and disappear after one day without use. Upper limit 512 MiB for all files together (`OPENKNX_MODEL_DISK_MB`; other stamps first, then oldest first), can be recreated at any time; Settings → General → "Cache" empties them (ARB-40) | Editor |
| `editor/logs/` | `telegram.log` (+ `.1`), `editor.log` | telegram log; program log of the desktop program | Editor |
| `devices/` | `devices.json` | managed devices; if the file is damaged, it is set aside and the backup is loaded | Devices |
| `editor/`, `devices/` | `view.json` | view of the user interface on the server (ARB-41): `{ format: 1, entries: { "openknx.…": text }, adopted? }`, `adopted` = the one-time adoption from the browser or from `desktop/view.json` has taken place; backup `view.json.bak`, unreadable file → `view.json.defekt` | Editor, Devices |
| `devices/` | `settings.json` | settings; the chosen Editor project (the id only) | Devices |
| `devices/catalog/` | `applications.json`, `releases.json`, `assets/` | cache of the toolbox catalog | Devices |
| `devices/files/` | any files | the only folder the file manager shares locally in network mode | Devices (and user) |
| `virtual/states/` | `<name>.xml` | topology, devices, couplers, ports and state of the installation in one file | Virtual |
| `virtual/states/` | `<name>.products/` | imported knxprods of the installation: `<sha8>-<name>.knxprod` unchanged (the folder is the list), `index.json` only as a cache (products, analysis; can be recreated) | Virtual |
| `virtual/` | `settings.json` | settings (language, network card); apply to every installation | Virtual |
| `<program>/desktop/` | `browser/`, `window.json`, `view.json` | profile of the built-in browser, window position and zoom; `view.json` (view of the user interface) only still for Virtual; for Editor and Devices it is the old state, adopted once into `<S>/<tool>/view.json` at the first start and never changed or deleted (ARB-41.7) | the desktop program |

Devices reads the projects of the Editor read-only from `<S>/editor/projects/` and never writes there.

## Project folder (`editor/projects/<id>/`)

Every project id exists only once, so backups and archive belong in the project folder. The project XML of the `.knxproj` is the state of the project.

| Path | Content |
|---|---|
| `knxproj/` | raw data of the project: `project/` (XML, attachments), `outer/`, `import.json` (origin, report, directory; makes the folder a project), if applicable `encrypted/` |
| `catalog.json`, `catalog/<pid>.knxprod` | project catalog: index and copies of the product files |
| `view/<device>.json` | view state per device (page, expanded nodes, language) |
| `summary.json`, `manage.json`, `cover.jpg` | key data for the project list, management across projects (archived), project picture |
| `vault.json` | only for encrypted projects: method, salt, check value |
| `cache/` | derived structure, links, device extracts and the extract of the ETS apps from the attachments; can be recreated at any time, in no backup state |
| `checkpoints/` | automatic backup states |
| `backups/` | backups of the project (normal .knxproj exports, manual and daily automatic, with index); was called `archive/` until 2026-11-11, renamed on first access |
| `work/` | only during an operation: `rekey/`, `restore/`, `upgrade/` (change password, reset, raise schema) |

`checkpoints/`, `backups/`, `work/` and `cache/` belong to no backup state: backup states do not copy them, restoring and
overwriting leave `backups/` in place, duplicating does not take them over. A running import builds its intermediate folder `editor/projects/import.<random>/`
and renames it at the end; leftover intermediate folders (and remnants in `work/uploads/`) are cleaned up at the next start. Details on every file: [docs/editor/betrieb/datenordner.md](docs/editor/betrieb/datenordner.md) (in German).

## Without internet (`shared/master/`)

Editor and Virtual load the official `knx_master.xml` per schema on demand from `https://update.knx.org/data/XML/project-<v>/knx_master.xml`. Whoever has no internet downloads the file
elsewhere from this address and uploads it in the settings under "KNX master" (Editor and Virtual) – or places it as `shared/master/project-<v>.xml` in the data folder; the program writes the matching `project-<v>.json` itself.
If you replace the `.xml` by hand while the old `.json` still lies next to it, the new file applies as soon as it passes the check (the `.json` is rewritten). The program does not delete an invalid file – it reports the reason (only if the `.json` certifies that the program wrote exactly these bytes and they are damaged nevertheless, it is discarded and loaded again). A file placed by hand is checked once completely for well-formedness; an **older** version placed by hand applies – it deliberately bypasses the version rule.
The "KNX master" box also loads from update.knx.org (again, too) and lets you download and remove files (loading only replaces with an equal or higher version on the internet); when uploading and when reading a knxprod or .knxproj only a newer master is adopted. A master with `MasterData@Version` 0 (master of the test devices) is not a public master and never enters the cache.

## Shared connections (`shared/connections.json`)

Editor and Devices use the same manual connection list, even if several run at the same time:
- **the last save wins** – no counter, no conflict handling in the user interface; you can edit in all programs at the same time;
- **write lock only for the write operation:** `connections.lock` exists only for the milliseconds of writing, so that two programs never
  write to the file at the same time; an orphaned lock (crash) expires after a short time;
- every save reads the file freshly right before, enters only the changed value and writes atomically (temporary file, rename);
  the state before stays as `connections.bak.json`;
- every query of the user interface reads the file freshly: the connection selection (Editor, Devices) and the "Own tunnels" card of the Editor poll every 3 s and show a change
  by another program simply as an updated list – without reloading, without a notice, like newly found interfaces of the search; an open edit form stays untouched (ARB-28.12).
  Virtual does not use the file: it does not choose a connection but only provides its own interfaces. `watch()` of the store reports foreign changes to the server (for future events).

## Start parameters

- `--data <folder>`: root `<S>` (Editor, Devices, Virtual); default per environment as in the table above.
- `--state <name>` (Virtual only): installation `<S>/virtual/states/<name>.xml`, default `default.xml`; a missing file is created at the first start as an empty installation,
  so several installations lie side by side. An installation file at any location is named by `--config <file>`; the settings stay in `<S>/virtual/settings.json`.
