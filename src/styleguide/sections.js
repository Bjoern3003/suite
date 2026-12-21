import { SECTIONS_GRUNDLAGEN } from './sections/grundlagen.js';
import { SECTIONS_LEISTEN_REITER } from './sections/leisten-reiter.js';
import { SECTIONS_BAUSTEINE } from './sections/bausteine.js';
import { SECTIONS_TABELLEN_BAEUME } from './sections/tabellen-baeume.js';
import { SECTIONS_DIALOGE } from './sections/dialoge.js';
import { SECTIONS_DIALOGE_IMPORT } from './sections/dialoge-import.js';
import { SECTIONS_ANSICHTEN } from './sections/ansichten.js';
import { SECTIONS_PROJEKT } from './sections/projekt.js';
import { SECTIONS_PROJEKT_EIGENSCHAFTEN } from './sections/projekt-eigenschaften.js';
import { SECTIONS_PROJEKT_SEITENLEISTE } from './sections/projekt-seitenleiste.js';
import { SECTIONS_DIAGNOSE } from './sections/diagnose.js';
import { SECTIONS_DIAGNOSE_TESTSUITE } from './sections/diagnose-testsuite.js';

export { BEREICHE } from './bereiche.js';
export const SECTIONS = [
  ...SECTIONS_GRUNDLAGEN, ...SECTIONS_LEISTEN_REITER, ...SECTIONS_BAUSTEINE, ...SECTIONS_TABELLEN_BAEUME,
  ...SECTIONS_DIALOGE, ...SECTIONS_DIALOGE_IMPORT, ...SECTIONS_ANSICHTEN,
  ...SECTIONS_PROJEKT, ...SECTIONS_PROJEKT_EIGENSCHAFTEN, ...SECTIONS_PROJEKT_SEITENLEISTE, ...SECTIONS_DIAGNOSE, ...SECTIONS_DIAGNOSE_TESTSUITE,
];
export const sectionsOf = (bereich) => SECTIONS.filter((s) => s.bereich === bereich);
