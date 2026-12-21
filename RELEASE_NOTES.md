## What's new

**Editor**
- **Large projects:** preparing, opening and importing projects no longer blocks the server. The heavy work runs in the background, so the Editor stays usable meanwhile. The server also uses much less memory and now copes with large projects on machines with only 1 GB of RAM, such as a small NAS.
- **Faster:** changing a parameter, saving and undo respond faster, especially in large projects.
- **Import:** saved parameter values are kept on import even if they are outside the allowed range or not in the list, as in the ETS6.
- **Import as copy and duplicating a project:** plug-in data and project files of the original are now copied too.
- **Project catalog:** applications without a catalog entry from their manufacturer now show product name, order number and medium from the device's hardware data. When you add them again, the missing entry is filled in.
- **Project catalog:** the "Remove" button removes all selected entries, just like the Del key.
- **Narrow number fields** show the number instead of the arrows, as in the ETS6.
- **View tabs:** clicking × only opens its menu and no longer switches to the tab. Middle-click closes the project.
- **Writing a value with DPT 10.001 (time of day):** the weekday is set to today.
- **Logic viewer:** an input that is switched on by the difference setting of the other input is now shown like any active input, with all its connections.
- **Welcome notice:** revised text and a link for donations.

**Virtual**
- The dropdown list in "Add coupler" and "Add device" no longer sticks out of the dialog.

**All tools**
- `npm start` and `npm run dev` accept `--port` to choose the port.

## Neu in dieser Version

**Editor**
- **Große Projekte:** Projekt vorbereiten, öffnen und importieren blockiert den Server nicht mehr. Die aufwendige Arbeit läuft im Hintergrund, der Editor bleibt währenddessen bedienbar. Der Server braucht deutlich weniger Arbeitsspeicher und kommt jetzt auch mit großen Projekten auf Rechnern mit nur 1 GB aus, etwa einer kleinen NAS.
- **Schneller:** Parameter ändern, Speichern und Rückgängig reagieren schneller, vor allem in großen Projekten.
- **Import:** Gespeicherte Parameterwerte bleiben beim Import erhalten, auch wenn sie außerhalb des erlaubten Bereichs liegen oder nicht in der Auswahl stehen, wie in der ETS6.
- **Import als Kopie und Projekt duplizieren:** Plug-in-Daten und Projektdateien des Originals werden jetzt mitkopiert.
- **Projektkatalog:** Applikationen ohne Katalogeintrag des Herstellers zeigen Produktname, Bestellnummer und Medium jetzt aus den Hardware-Angaben des Geräts. Beim erneuten Übernehmen wird der fehlende Eintrag ergänzt.
- **Projektkatalog:** Der Knopf „Entfernen“ entfernt alle markierten Einträge, wie die Entf-Taste.
- **Schmale Zahlenfelder** zeigen die Zahl statt der Pfeile, wie die ETS6.
- **Ansichts-Reiter:** Ein Klick auf × öffnet nur das Menü und wechselt nicht mehr zum Reiter. Ein Mittelklick schließt das Projekt.
- **Wert schreiben mit DPT 10.001 (Uhrzeit):** Der Wochentag ist mit heute vorbelegt.
- **Logikviewer:** Ein Eingang, den die Differenz-Einstellung des anderen Eingangs einschaltet, erscheint jetzt wie jeder aktive Eingang, mit allen seinen Verbindungen.
- **Willkommenshinweis:** überarbeiteter Text und ein Link zum Spenden.

**Virtual**
- Die Klappliste in „Koppler hinzufügen“ und „Gerät hinzufügen“ ragt nicht mehr über den Dialog hinaus.

**Alle Werkzeuge**
- `npm start` und `npm run dev` nehmen `--port` für die Wahl des Ports an.
