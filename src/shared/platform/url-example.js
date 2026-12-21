import { N_ } from '../core/i18n.js';

const NAME = /^[a-z0-9]+$/;

export function exampleName(search) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has('example')) return null;
  const name = params.get('example');
  return NAME.test(name) ? { name } : { invalid: true, value: name };
}

export async function fetchExample(name, { fetch = globalThis.fetch, base = globalThis.location?.href, signal } = {}) {
  if (typeof name !== 'string' || !NAME.test(name)) throw Object.assign(new Error('Ungültiger Beispielname'), { invalid: true });
  const file = `${name}.knxproj`;
  const url = new URL(`../viewer-examples/${file}`, base);
  const res = await fetch(url, { cache: 'no-cache', signal });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, notFound: res.status === 404 });
  return new File([await res.blob()], file, { type: 'application/octet-stream' });
}

const PA = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d?)\.(0|[1-9]\d{0,2})$/;
export function paramPa(search) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has('pa')) return null;
  const value = params.get('pa');
  const m = PA.exec(value);
  return m && +m[1] <= 15 && +m[2] <= 15 && +m[3] <= 255 ? { pa: value } : { invalid: true, value };
}

export function paramPage(search) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has('page')) return null;
  const value = params.get('page');
  return value.trim() ? { page: value.trim() } : { invalid: true, value };
}

export const LOGIC_EXTENSION = 'openknx-logik';
const LOGIC_CHANNEL = /^[1-9]\d?$/;
export function paramLogic(search) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has('logic')) return null;
  const value = params.get('logic').trim();
  if (!value) return { channel: null };
  return LOGIC_CHANNEL.test(value) ? { channel: Number(value) } : { invalid: true, value };
}
export const logicQuery = (channel) => (Number.isInteger(channel) && channel >= 1 && channel <= 99 ? `&logic=${channel}` : '&logic');

export async function openExample({ search, fetch, base, openFiles, openDevice, setStatus, message, t }) {
  const ex = exampleName(search);
  if (!ex) return;
  if (ex.invalid) {
    const wert = ex.value.length > 40 ? `${ex.value.slice(0, 40)}…` : ex.value;
    setStatus(wert
      ? t(N_('Ungültiger Beispielname „{name}“ – erlaubt sind nur kleine Buchstaben und Ziffern.'), { name: wert })
      : t(N_('Kein Beispielname angegeben – erlaubt sind nur kleine Buchstaben und Ziffern.')), 'note');
    return;
  }
  const datei = `${ex.name}.knxproj`;
  setStatus(t(N_('Lade „{datei}“ …'), { datei }));
  let file;
  try {
    file = await fetchExample(ex.name, { fetch, base });
  } catch (e) {
    setStatus('');
    await message(e?.notFound
      ? t(N_('Das Beispielprojekt „{datei}“ wurde nicht gefunden.'), { datei })
      : e?.status
        ? t(N_('Das Beispielprojekt „{datei}“ konnte nicht geladen werden: {fehler}'), { datei, fehler: e.message })
        : t(N_('Das Beispielprojekt „{datei}“ konnte nicht geladen werden (keine Verbindung).'), { datei }));
    return;
  }
  const pa = paramPa(search);
  const springen = !!pa && !pa.invalid && typeof openDevice === 'function';
  const project = await openFiles([file], { navigate: !springen });
  if (!pa || !project?.id || typeof openDevice !== 'function') return;
  if (pa.invalid) {
    const wert = pa.value.length > 40 ? `${pa.value.slice(0, 40)}…` : pa.value;
    setStatus(wert
      ? t(N_('Ungültige physikalische Adresse „{pa}“ – erwartet wird Bereich.Linie.Gerät, z. B. 1.0.1.'), { pa: wert })
      : t(N_('Keine physikalische Adresse angegeben – erwartet wird Bereich.Linie.Gerät, z. B. 1.0.1.')), 'note');
    return;
  }
  if (!springen) return;
  const pg = paramPage(search);
  const page = pg && !pg.invalid ? pg.page : undefined;
  const cut = (v) => (v.length > 40 ? `${v.slice(0, 40)}…` : v);
  const lg = paramLogic(search);
  if (lg) {
    const resL = await openDevice(project.id, pa.pa, { logic: lg.invalid ? { channel: null } : { channel: lg.channel } });
    if (resL === 'missing') setStatus(t(N_('Im Projekt gibt es kein Gerät mit der physikalischen Adresse {pa}.'), { pa: pa.pa }), 'note');
    else if (resL === 'nologic') setStatus(t(N_('Das Gerät hat keinen Logikkanal in Betrieb.')), 'note');
    else if (resL === 'logicoff') setStatus(t(N_('Kanal ist nicht in Betrieb')), 'note');
    else if (lg.invalid && resL === 'opened') setStatus(t(N_('Ungültige Kanalnummer „{logic}“ – erwartet wird eine Zahl von 1 bis 99.'), { logic: cut(lg.value) }), 'note');
    return;
  }
  const res = await (page !== undefined ? openDevice(project.id, pa.pa, { page }) : openDevice(project.id, pa.pa));
  if (res === 'missing') {
    setStatus(t(N_('Im Projekt gibt es kein Gerät mit der physikalischen Adresse {pa}.'), { pa: pa.pa }), 'note');
  } else if (res === 'nopage') {
    setStatus(t(N_('Das Gerät hat keine sichtbare Parameterseite „{page}“.'), { page: cut(page) }), 'note');
  } else if (pg?.invalid && res === 'opened') {
    setStatus(t(N_('Kein Seitenname angegeben – erwartet wird der Name einer Parameterseite des Geräts.')), 'note');
  }
}
