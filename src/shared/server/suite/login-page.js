import crypto from 'node:crypto';
import { createI18n, N_ } from '../../core/i18n.js';
import { LOGO } from './error-page.js';

const CSS = `body { margin: 0; }
.login { position: fixed; inset: 0; box-sizing: border-box; padding: 16px; display: flex; flex-direction: column; align-items: center; overflow: auto;
  background: #449841; color: #fff; font-family: "Segoe UI", Selawik, "Segoe UI Symbol", Tahoma, Arial, sans-serif; font-size: 12px; }
.login-brand { margin-top: auto; display: flex; flex-direction: column; align-items: center; flex: none; }
.login-logo { display: flex; align-items: center; justify-content: center; width: 84px; height: 84px; margin-bottom: 16px; border-radius: 10px; background: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.18); }
.login-logo svg { width: 64px; height: 64px; }
.login-name { margin-bottom: 24px; font-size: 22px; }
.login-card { margin-bottom: auto; display: flex; flex-direction: column; flex: none; box-sizing: border-box; width: min(400px, calc(100vw - 32px)); padding: 32px; border-radius: 12px; background: #fff; color: #333; box-shadow: 0 2px 8px rgba(0,0,0,.18); }
.login-title { margin: 0; font-size: 20px; font-weight: 600; line-height: 28px; }
.login-sub { margin: 4px 0 24px; color: #808080; line-height: 16px; }
.login-label { margin-bottom: 6px; font-size: 13px; font-weight: 600; line-height: 18px; color: #2d2c2f; }
.login-input { box-sizing: border-box; width: 100%; height: 40px; padding: 0 12px; border: 1px solid #b8b8b8; border-radius: 6px; background: #fff; color: #333; font: inherit; font-size: 14px; }
.login-input:focus { outline: none; border-color: #006ab1; box-shadow: inset 0 0 0 1px #006ab1; }
.login-input[aria-invalid="true"] { border-color: #c75150; box-shadow: inset 0 0 0 1px #c75150; }
.login-submit { box-sizing: border-box; width: 100%; height: 40px; margin-top: 12px; padding: 0 16px; border: 0; border-radius: 6px; background: #449841; color: #fff; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
.login-submit:hover { background: #3a8337; }
.login-submit:focus-visible { outline: 2px solid #006ab1; outline-offset: 2px; }
.login-error { margin: 8px 0 0; color: #c75150; line-height: 16px; }
`;

export const LOGIN_CSP = `default-src 'none'; style-src 'sha256-${crypto.createHash('sha256').update(CSS).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;

const TITLE = N_('Anmeldung');
const SUB = N_('Bitte Passwort eingeben, um die OpenKNX Suite zu öffnen.');
const LABEL = N_('Passwort');
const SUBMIT = N_('Anmelden');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function loginPage({ lang = 'de', action = '_login', next = '', error = '', params = {} } = {}) {
  const { t, lang: code } = createI18n(lang);
  const err = error ? t(error, params) : '';
  return `<!doctype html>
<html lang="${code}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenKNX Suite</title>
<style>${CSS}</style>
</head>
<body>
<div class="login">
<div class="login-brand"><div class="login-logo">${LOGO}</div><div class="login-name"><strong>OpenKNX</strong> Suite</div></div>
<form class="login-card" method="post" action="${esc(action)}">
<h1 class="login-title">${esc(t(TITLE))}</h1>
<p class="login-sub">${esc(t(SUB))}</p>
<label class="login-label" for="login-password">${esc(t(LABEL))}</label>
<input class="login-input" id="login-password" name="password" type="password" autocomplete="current-password" spellcheck="false" autofocus required${err ? ' aria-invalid="true" aria-describedby="login-error"' : ''}>
<input type="hidden" name="next" value="${esc(next)}">
<button class="login-submit" type="submit">${esc(t(SUBMIT))}</button>
${err ? `<p class="login-error" id="login-error" role="alert">${esc(err)}</p>\n` : ''}</form>
</div>
</body>
</html>
`;
}
