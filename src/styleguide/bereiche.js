export const DOKU_WURZEL = 'src/shared/design/komponenten';

export const BEREICHE = [
  { key: 'grundlagen', title: 'Grundlagen', icon: 'palette-outline', intro: 'Token-Tafeln (Farben, Schrift, Maße), Schriftdateien, Grundstile, aktiver Bereich und der Scrollbalken als Linie.' },
  { key: 'leisten-reiter', title: 'Leisten und Reiter', icon: 'dock-top', intro: 'Titelleiste, Hauptleiste und Werkzeugleiste (Leistenregel), Reiterleisten, Splitter, geteilte Ansicht und Kanäle.' },
  { key: 'bausteine', title: 'Bausteine', icon: 'widgets-outline', intro: 'Knöpfe, Felder und Auswahl: Schaltflächen, Zahl mit Spinner, Datum, Farbe, Adressen, Suchfeld, Auswahlfeld, Schrittleiste und Tooltip.' },
  { key: 'tabellen-baeume', title: 'Tabellen und Bäume', icon: 'file-tree-outline', intro: 'Spaltentabellen mit Spaltenmenü, Zeilen-Fortschritt, Baum und Topologie-Baum.' },
  { key: 'dialoge', title: 'Dialoge', icon: 'dock-window', intro: 'Gerüst und Rückfragen, Eingabe-, Import-, Hinzufügen- und Listendialoge, Geräteinfo, Projekt teilen, Gruppenadressen.' },
  { key: 'ansichten', title: 'Ansichten', icon: 'monitor-dashboard', intro: 'Geräteansicht, Parameterseite mit Steuerelementen, Speicher, Kontexthilfe, Einstellungen, Startseiten, Katalog und Ansichtsrahmen.' },
  { key: 'projekt', title: 'Projekt', icon: 'folder-outline', intro: 'Projektleiste und -fenster, Projekt-Eigenschaften und Tags, Seitenleiste (Eigenschaften, Aufgaben, Historie, Operationen), Verknüpfen.' },
  { key: 'diagnose', title: 'Diagnose', icon: 'stethoscope', intro: 'Gruppenmonitor, Busmonitor, Linien-Scan und Sende-Bereich der Diagnose (nur Editor).' },
  { key: 'devices', title: 'Devices', icon: 'chip', intro: 'Oberfläche des Gerätemanagers (OpenKNX Devices): eigenes Stylesheet src/devices/ui/devices.css, noch kein Muster auf dieser Seite – die Beschreibung steht in der Doku.' },
  { key: 'virtual', title: 'Virtual', icon: 'lan-connect', intro: 'Oberfläche von OpenKNX Virtual: eigenes Stylesheet src/virtual/ui/virtual.css, noch kein Muster auf dieser Seite – die Beschreibung steht in der Doku.' },
];
export const BEREICH_KEYS = BEREICHE.map((b) => b.key);
export const bereichOf = (key) => BEREICHE.find((b) => b.key === key) ?? null;
export const dokuPfad = (doku) => `${DOKU_WURZEL}/${doku}`;

export const GRUPPEN = [
  { key: 'start', title: 'Übersicht', icon: 'view-dashboard-outline', bereiche: [] },
  { key: 'grundlagen', title: 'Grundlagen', icon: 'palette-outline', bereiche: ['grundlagen', 'leisten-reiter'] },
  { key: 'bausteine', title: 'Bausteine', icon: 'widgets-outline', bereiche: ['bausteine', 'tabellen-baeume', 'dialoge'] },
  { key: 'ansichten', title: 'Ansichten', icon: 'monitor-dashboard', bereiche: ['ansichten', 'projekt', 'diagnose'] },
  { key: 'werkzeuge', title: 'Werkzeuge', icon: 'toolbox-outline', bereiche: ['devices', 'virtual'] },
  { key: 'dpt-alle', title: 'Datenpunkttypen', icon: 'format-list-numbered', bereiche: [] },
];
export const gruppeOf = (bereich) => GRUPPEN.find((g) => g.bereiche.includes(bereich)) ?? null;
