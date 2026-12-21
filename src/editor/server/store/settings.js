
import { LEGACY_TOKEN_KEY, createSettingsFile } from './settings-file.js';
import { StoreError } from './projects.js';
import { isSettingCharset } from '../../../shared/core/charset.js';
import { isBackupPatch, readStoredBackup } from '../../../shared/core/backup.js';
import { isDiagnosticsPatch } from '../../../shared/core/diagnostics-settings.js';
import { isIdleLockMinutes } from '../../../shared/core/idle-lock.js';
import { isLanguage } from '../../../shared/core/ui-language.js';
import { isProductSearchToken } from '../../../shared/core/product-search-token.js';
import { createNodeLanguageStore } from '../../../shared/server/ui-language.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';

export const SETTING_KEYS = ['charset', 'backup', 'diagnostics', 'telegramLog', 'askDeviceCertificate', 'developerMode', 'showWelcome', 'idleLockMinutes', 'apduLimit239', 'productSearchToken', 'tablesAllDevices', 'extensionsDisabled'];
export const MAX_EXTENSIONS_DISABLED = 200;
const EXTENSION_ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const VALID = {
  charset: (v) => isSettingCharset(v),
  backup: (v) => isBackupPatch(v),
  diagnostics: (v) => isDiagnosticsPatch(v),
  telegramLog: (v) => typeof v === 'boolean',
  askDeviceCertificate: (v) => typeof v === 'boolean',
  developerMode: (v) => typeof v === 'boolean',
  showWelcome: (v) => typeof v === 'boolean',
  idleLockMinutes: (v) => isIdleLockMinutes(v),
  apduLimit239: (v) => typeof v === 'boolean',
  productSearchToken: (v) => isProductSearchToken(v),
  tablesAllDevices: (v) => typeof v === 'boolean',
  extensionsDisabled: (v) => Array.isArray(v) && v.length <= MAX_EXTENSIONS_DISABLED && v.every((x) => typeof x === 'string' && x.length <= 60 && EXTENSION_ID_RE.test(x)),
};

const now = () => new Date().toISOString();

function clean(obj) {
  const out = {};
  for (const k of SETTING_KEYS) {
    if (!obj) break;
    if (k === 'backup') {
      const b = readStoredBackup(obj.backup);
      if (b && Object.keys(b).length) out.backup = b;
    } else if (VALID[k](obj[k])) out[k] = obj[k];
  }
  return out;
}

function masked(settings) {
  if (!('productSearchToken' in settings)) return settings;
  const { productSearchToken, ...rest } = settings;
  return { ...rest, productSearchTokenSet: true };
}

export function createSettingsStore({ dataDir, language }) {
  if (!dataDir) throw new Error('createSettingsStore: dataDir fehlt');
  const file = createSettingsFile({ dataDir });
  const lang = language ?? createNodeLanguageStore({ file: dataLayout(dataDir).shared.language, bak: dataLayout(dataDir).shared.languageBak });

  function withLegacyToken(doc) {
    if (!doc || VALID.productSearchToken(doc.productSearchToken)) return doc;
    const old = Object.hasOwn(doc, LEGACY_TOKEN_KEY) ? doc[LEGACY_TOKEN_KEY] : undefined;
    return VALID.productSearchToken(old) ? { ...doc, productSearchToken: old } : doc;
  }

  function current(strict = false) {
    const { doc, stored } = file.load({ strict });
    return { settings: clean(withLegacyToken(doc)), stored };
  }

  function write(settings) {
    const { doc } = file.load({ strict: true });
    const rest = Object.fromEntries(Object.entries(doc).filter(([k]) => k !== 'savedAt' && k !== LEGACY_TOKEN_KEY && !SETTING_KEYS.includes(k)));
    file.save({ ...settings, ...rest, savedAt: now() });
    return settings;
  }

  function getSettings() {
    return withLang(masked(current().settings));
  }

  function productSearchToken() {
    try { return current().settings.productSearchToken ?? ''; } catch { return ''; }
  }

  function withLang(settings) {
    const l = lang.get();
    const withDesc = lang.getDescription?.() ? { descriptionInName: true, ...settings } : settings;
    return l ? { lang: l, ...withDesc } : withDesc;
  }

  function updateSettings(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new StoreError(400, 'Ungültige Einstellungen.');
    const onlyLang = Object.keys(patch).every((k) => k === 'lang' || k === 'descriptionInName');
    const next = onlyLang ? {} : { ...current(true).settings };
    let newLang, newDesc;
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'lang') {
        if (v !== null && v !== '' && !isLanguage(v)) throw new StoreError(400, 'Ungültiger Wert für die Einstellung {key}.', { key: k }, { key: k });
        newLang = v ?? '';
        continue;
      }
      if (k === 'descriptionInName') {
        if (v !== null && typeof v !== 'boolean') throw new StoreError(400, 'Ungültiger Wert für die Einstellung {key}.', { key: k }, { key: k });
        newDesc = v === true;
        continue;
      }
      if (!SETTING_KEYS.includes(k)) throw new StoreError(400, 'Unbekannte Einstellung: {key}.', { key: k }, { key: k });
      if (v === null || v === '') { delete next[k]; continue; }
      if (!VALID[k](v)) throw new StoreError(400, 'Ungültiger Wert für die Einstellung {key}.', { key: k }, { key: k });
      if (k === 'extensionsDisabled') {
        const list = [...new Set(v)];
        if (list.length === 0) delete next[k]; else next[k] = list;
        continue;
      }
      next[k] = k === 'backup' || k === 'diagnostics' ? { ...(next[k] ?? {}), ...v } : v;
      if (k === 'backup' && 'checkpoint' in v) delete next.backup.interval;
    }
    if (newLang !== undefined) {
      try { lang.set(newLang); } catch (e) { if (e?.name === 'LanguageError') throw new StoreError(e.status, e.text, {}, e.params); throw e; }
    }
    if (newDesc !== undefined) {
      try { lang.setDescription(newDesc); } catch (e) { if (e?.name === 'LanguageError') throw new StoreError(e.status, e.text, {}, e.params); throw e; }
    }
    const written = onlyLang ? current().settings : write(next);
    return withLang(masked(written));
  }

  function getSettingsStrict() {
    return masked(current(true).settings);
  }

  return { getSettings, getSettingsStrict, updateSettings, productSearchToken };
}
