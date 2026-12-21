import { ctxKey } from '../context.js';

export default {
  'KNX-Master': 'KNX master',
  'Der KNX-Master (knx_master.xml) enthält die Stammdaten (Datentypen, Medien, Hersteller …) für den Export und die Ansicht; je Projektschema gibt es einen. Er wird bei Bedarf automatisch von update.knx.org geladen; bringt eine eingelesene knxprod oder ein importiertes Projekt einen neueren mit, wird dieser übernommen. Hier lässt er sich aus dem Internet laden, hochladen, herunterladen oder entfernen.':
    'The KNX master (knx_master.xml) holds the master data (data types, media, manufacturers …) for export and display; there is one per project schema. It is loaded automatically from update.knx.org when needed; if an imported knxprod or project brings a newer one, it is adopted. Here it can be loaded from the internet, uploaded, downloaded or removed.',
  'Der KNX-Master (knx_master.xml) enthält die Stammdaten (Datentypen, Medien, Hersteller …) für den Download der Testgeräte als ETS-Fassung; je Projektschema gibt es einen. Er wird bei Bedarf automatisch von update.knx.org geladen; bringt eine eingelesene knxprod einen neueren mit, wird dieser übernommen. Hier lässt er sich aus dem Internet laden, hochladen, herunterladen oder entfernen.':
    'The KNX master (knx_master.xml) holds the master data (data types, media, manufacturers …) for downloading the test devices as an ETS version; there is one per project schema. It is loaded automatically from update.knx.org when needed; if an imported knxprod brings a newer one, it is adopted. Here it can be loaded from the internet, uploaded, downloaded or removed.',
  'Aus Internet laden': 'Load from internet',
  'Hochladen': 'Upload',
  [ctxKey('Master', 'Herunterladen')]: 'Download',
  'Master eines Schemas von update.knx.org laden (ein vorhandener wird ersetzt)': 'Load the master of a schema from update.knx.org (an existing one is replaced)',
  'knx_master.xml hochladen (das Schema wird aus der Datei erkannt)': 'Upload knx_master.xml (the schema is detected from the file)',
  'Master als Datei speichern': 'Save the master as a file',
  'Noch kein Master geladen.': 'No master loaded yet.',
  'Schema {n} (ETS {version})': 'Schema {n} (ETS {version})',
  'Schema {n}': 'Schema {n}',
  '{schema} (ETS {version})': '{schema} (ETS {version})',
  'vorhanden': 'present',
  'wird geladen …': 'loading …',
  'Die Datei ist zu groß (höchstens {max}).': 'The file is too large (at most {max}).',
  'Master für Schema {n} entfernen? Er wird bei Bedarf neu geladen.': 'Remove the master for schema {n}? It is loaded again when needed.',
  'Master entfernen': 'Remove master',
};
