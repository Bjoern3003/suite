import crypto from 'node:crypto';
import { createI18n, N_ } from '../../core/i18n.js';
import { TITLES } from './start-page.js';

const GREEN = '#449841';
const CSS = `body { margin: 0; }
#ld-splash { --ld-green: ${GREEN}; --ld-font: "Segoe UI", Selawik, "Segoe UI Symbol", Tahoma, Arial, sans-serif; --ld-size: 12px;
  position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  background: var(--ld-green); color: #fff; font-family: var(--ld-font); font-size: var(--ld-size); }
#ld-splash .ld-logo { width: 84px; height: 84px; background: #fff; border-radius: 10px; display: flex; align-items: center; justify-content: center; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(0,0,0,.18); }
#ld-splash .ld-logo svg { width: 64px; height: 64px; }
#ld-splash .ld-name { font-size: 22px; margin-bottom: 22px; }
#ld-splash .err { max-width: min(460px, 86vw); text-align: center; }
#ld-splash .err-code { font-size: 88px; line-height: 1; font-weight: 600; letter-spacing: 2px; font-variant-numeric: tabular-nums; }
#ld-splash .err-title { margin: 12px 0 0; font-size: 22px; font-weight: 600; }
#ld-splash .err-text { margin: 10px 0 0; font-size: 14px; line-height: 1.5; color: rgba(255,255,255,.92); }
#ld-splash .err-addr { font-family: Consolas, "Courier New", monospace; background: rgba(0,0,0,.16); border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
#ld-splash .err-actions { margin-top: 22px; display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
#ld-splash .err-actions a { display: inline-block; font: inherit; font-size: 14px; font-weight: 600; padding: 6px 18px; border-radius: 4px; background: #fff; color: #3a8337; text-decoration: none; }
#ld-splash .err-actions a:hover { background: #e8f3e7; color: #2e6a2c; }
#ld-splash .err-actions a:active { background: #d4e8d2; color: #2e6a2c; }
#ld-splash .err-actions a:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
#ld-splash .err-actions a.err-alt { background: none; color: #fff; box-shadow: inset 0 0 0 1px rgba(255,255,255,.7); }
#ld-splash .err-actions a.err-alt:hover { background: rgba(255,255,255,.14); color: #fff; }
`;
export const LOGO = `<svg viewBox="0 0 32 32" fill="none" shape-rendering="crispEdges" aria-hidden="true"><line x1="7" y1="20" x2="7" y2="15" stroke="${GREEN}" stroke-width="2"/><line x1="25" y1="17" x2="25" y2="12" stroke="${GREEN}" stroke-width="2"/><line y1="16" x2="32" y2="16" stroke="${GREEN}" stroke-width="2"/><rect x="2" y="21" width="10" height="10" fill="${GREEN}"/><rect x="20" y="1" width="10" height="10" fill="${GREEN}"/><rect x="22" y="23" width="6" height="6" stroke="${GREEN}" stroke-width="2"/><rect x="4" y="3" width="6" height="6" stroke="${GREEN}" stroke-width="2"/></svg>`;

export const ERROR_CSP = `default-src 'none'; style-src 'sha256-${crypto.createHash('sha256').update(CSS).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;

const CASES = {
  forbidden: { title: N_('Zugriff nicht erlaubt'), text: N_('Die Adresse {address} ist für diesen Server nicht freigegeben.'), actions: [] },
  badrequest: { title: N_('Ungültige Anfrage'), text: N_('Die Anfrage konnte nicht verarbeitet werden. Steht ein Reverse-Proxy davor, prüfe dessen Weiterleitung.'), actions: ['home'] },
  notfound: { title: N_('Nicht gefunden'), text: N_('Diese Seite gibt es hier nicht.'), actions: ['home'] },
  'tool-off': { title: N_('Werkzeug nicht eingeschaltet'), text: N_('{tool} ist in diesem Image nicht eingeschaltet.'), actions: ['home'] },
  method: { title: N_('Methode nicht erlaubt'), text: N_('Diese Adresse beantwortet nur Abrufe.'), actions: ['home'] },
  internal: { title: N_('Interner Fehler'), text: N_('Die Anfrage ist fehlgeschlagen. Versuche es gleich noch einmal.'), actions: ['reload'] },
  unreachable: { title: N_('Werkzeug nicht erreichbar'), text: N_('Das Werkzeug antwortet nicht. Lade die Seite gleich neu.'), actions: ['reload', 'home'] },
  starting: { title: N_('Werkzeug startet noch'), text: N_('Das Werkzeug startet noch. Lade die Seite in wenigen Sekunden neu.'), actions: ['reload', 'home'] },
};
const FORBIDDEN_NO_ADDRESS = N_('Dein Zugriff ist für diesen Server nicht freigegeben.');
const ACTIONS = { home: N_('Zur Startseite'), reload: N_('Neu laden') };
const TOOLS = TITLES;
const BY_STATUS = { 400: 'badrequest', 403: 'forbidden', 404: 'notfound', 405: 'method', 500: 'internal', 502: 'unreachable', 503: 'starting' };

export const statusKind = (status) => BY_STATUS[status] ?? 'internal';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function homeHref(path) {
  const p = String(path ?? '');
  if (!p.startsWith('/')) return './';
  const ups = p.split('?')[0].split('#')[0].split('/').length - 2;
  return ups > 0 ? '../'.repeat(ups) : './';
}

export function errorPage({ status = 500, kind, lang = 'de', address = '', tool = '', home = './' } = {}) {
  const { t, lang: code } = createI18n(lang);
  const key = Object.hasOwn(CASES, kind) ? kind : statusKind(status);
  const c = CASES[key];
  const addr = String(address ?? '').slice(0, 45);
  let text;
  if (key === 'forbidden') {
    text = addr ? esc(t(c.text)).replace('{address}', () => `<span class="err-addr">${esc(addr)}</span>`) : esc(t(FORBIDDEN_NO_ADDRESS));
  } else if (key === 'tool-off') {
    const def = TOOLS[tool];
    text = esc(t(c.text, { tool: def ? (def.name ?? t(def.text)) : String(tool).slice(0, 20) }));
  } else text = esc(t(c.text));
  const links = c.actions.map((a, i) => `<a${i > 0 ? ' class="err-alt"' : ''} href="${a === 'home' ? esc(home) : ''}">${esc(t(ACTIONS[a]))}</a>`);
  return `<!doctype html>
<html lang="${code}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenKNX Suite</title>
<style>${CSS}</style>
</head>
<body>
<div id="ld-splash">
<div class="ld-logo">${LOGO}</div>
<div class="ld-name"><strong>OpenKNX</strong> Suite</div>
<main class="err"><div class="err-code">${Number(status) || 500}</div><h1 class="err-title">${esc(t(c.title))}</h1><p class="err-text">${text}</p>${links.length ? `<div class="err-actions">${links.join('')}</div>` : ''}</main>
</div>
</body>
</html>
`;
}
