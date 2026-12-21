import { N_ } from './i18n.js';

export const LANGUAGES = [
  { value: '', label: N_('Automatisch (Sprache des Browsers)') },
  { value: 'de-DE', label: 'Deutsch', own: true },
  { value: 'en-US', label: 'English', own: true },
];

export function languageOptions(stored) {
  if (typeof stored !== 'string' || stored === '' || LANGUAGES.some((o) => o.value === stored)) return LANGUAGES;
  return [...LANGUAGES, { value: stored, label: stored, own: true }];
}

const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/;

export const isLanguage = (v) => v === '' || (typeof v === 'string' && v.length <= 35 && LANG_RE.test(v));

export class LanguageError extends Error {
  constructor(status, message, params = null) {
    super(message);
    this.name = 'LanguageError';
    this.status = status;
    this.text = message;
    this.params = params;
  }
}

function readDoc(io, file) {
  let text;
  try { text = io.read(file); } catch { return { state: 'io', doc: {} }; }
  if (text === null || text === undefined) return { state: 'none', doc: {} };
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? { state: 'ok', doc: v } : { state: 'broken', doc: {} };
  } catch { return { state: 'broken', doc: {} }; }
}

export function createLanguageStore({ file, bak, io, now = () => new Date().toISOString() }) {
  if (!file || !bak || !io) throw new Error('createLanguageStore: file, bak oder io fehlt');

  function get() {
    const f = readDoc(io, file);
    if (f.state === 'ok') return isLanguage(f.doc.lang) ? f.doc.lang : '';
    if (f.state === 'broken') { const b = readDoc(io, bak); if (b.state === 'ok' && isLanguage(b.doc.lang)) return b.doc.lang; }
    return '';
  }

  const baseDoc = (f) => (f.state === 'broken' ? (() => { const b = readDoc(io, bak); return b.state === 'ok' ? b.doc : {}; })() : f.doc);

  function set(lang) {
    if (!isLanguage(lang)) throw new LanguageError(400, N_('Ungültige Sprache.'));
    const f = readDoc(io, file);
    if (f.state === 'io') throw new LanguageError(409, N_('Die Spracheinstellung (language.json) ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));
    const rest = Object.fromEntries(Object.entries(baseDoc(f)).filter(([k]) => k !== 'lang' && k !== 'savedAt'));
    if (f.state === 'ok') { try { io.copy(file, bak); } catch { } }
    io.write(file, JSON.stringify({ lang, ...rest, savedAt: now() }, null, 2));
    return lang;
  }

  function getDescription() {
    const f = readDoc(io, file);
    if (f.state === 'ok') return f.doc.descriptionInName === true;
    if (f.state === 'broken') { const b = readDoc(io, bak); if (b.state === 'ok') return b.doc.descriptionInName === true; }
    return false;
  }

  function setDescription(on) {
    if (typeof on !== 'boolean') throw new LanguageError(400, N_('Ungültiger Wert.'));
    const f = readDoc(io, file);
    if (f.state === 'io') throw new LanguageError(409, N_('Die Spracheinstellung (language.json) ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));
    const rest = Object.fromEntries(Object.entries(baseDoc(f)).filter(([k]) => k !== 'descriptionInName' && k !== 'savedAt'));
    if (f.state === 'ok') { try { io.copy(file, bak); } catch { } }
    io.write(file, JSON.stringify({ ...rest, descriptionInName: on, savedAt: now() }, null, 2));
    return on;
  }

  return { get, set, getDescription, setDescription };
}
