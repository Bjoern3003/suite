import { el, t, tn, ask, messageBox, createFormDialog } from './bridge/editor-ui.mjs';
import { errorDetail, entryLabel, productVersionText } from './labels.js';
import { withProgress } from './busy-progress.js';

export const OWN_GROUP = () => t('Eigene knxprods');

export const importedEntries = (products) => (products?.products ?? []).filter((p) => p.source === 'imported');

export const importedByKey = (products, key) => importedEntries(products).find((p) => p.key === key) ?? null;

const appLabel = (p) => [p.appName, p.appVersionText].filter(Boolean).join(' ') || p.appId || p.key;

export function productGroups(entries) {
  const out = new Map();
  for (const p of entries) {
    const id = `${p.file?.sha8 ?? ''}|${p.catalogId ?? p.key}|${p.kind}`;
    if (!out.has(id)) out.set(id, { id, first: p, apps: [] });
    out.get(id).apps.push(p);
  }
  return [...out.values()];
}

export function applicationOptions(products, key) {
  const p = importedByKey(products, key);
  if (!p) return [];
  const group = productGroups(importedEntries(products)).find((g) => g.apps.some((a) => a.key === key));
  return group && group.apps.length > 1 ? group.apps.map((a) => ({ value: a.key, label: appLabel(a) + (a.reconstruct?.pending ? ` (${t('wird geprüft …')})` : '') })) : [];
}

export const importedLabel = (p, withVersion = false, pending = !!p.reconstruct?.pending) => `${[p.name, p.orderNumber, withVersion ? productVersionText(p) : ''].filter(Boolean).join(' · ') || p.key} (${p.file?.name ?? ''})${pending ? ` (${t('wird geprüft …')})` : ''}`;

export function reconstructTitle(rc) {
  return rc?.ergebnis === 'nicht' ? t('Nicht rekonstruierbar') : t('Nicht garantiert rekonstruierbar');
}

export function reconstructReasons(rc) {
  const out = [];
  if (rc?.error) out.push(t('Die Analyse dieser Applikation ist gescheitert.'));
  else if (rc?.ergebnis === 'nicht') out.push(t('Laut Analyse wird die Maske dieser Applikation nicht aus dem Gerät gelesen.'));
  else if (rc?.ergebnis === 'nichtGarantiert') {
    const n = rc.zahlen?.parameterBetroffen ?? 0;
    const m = rc.zahlen?.kosBetroffen ?? 0;
    if (n + m > 0) {
      const pn = tn(n, '1 Parameter', '{n} Parameter'); const pm = tn(m, '1 Kommunikationsobjekt', '{n} Kommunikationsobjekte');
      const parts = n && m ? t('{a} und {b}', { a: pn, b: pm }) : n ? pn : pm;
      out.push(tn(n + m === 1 ? 1 : 2, '{parts} hängt von Werten ab, die nicht im Gerät gespeichert werden.', '{parts} hängen von Werten ab, die nicht im Gerät gespeichert werden.', { parts }));
    } else if (!rc.zahlen?.nichtLesbar) out.push(t('Laut Analyse hängen Parameter oder Kommunikationsobjekte von Parametern ab, die nie im Gerät gespeichert werden.'));
  }
  const lost = rc?.zahlen?.nichtLesbar ?? 0;
  if (lost && !rc.error) out.push(tn(lost, '1 Parameter wird im Gerät gespeichert, ist dort nach dem Laden aber nicht lesbar.', '{n} Parameter werden im Gerät gespeichert, sind dort nach dem Laden aber nicht lesbar.'));
  if (rc?.hersteller === 'no') out.push(t('Laut Hersteller (Reconstructable="false") ist eine Rekonstruktion nicht vorgesehen.'));
  return out;
}

export const pendingProblem = (products, key) => (importedByKey(products, key)?.reconstruct?.pending ? t('Die Rekonstruierbarkeit wird noch geprüft – einen Moment bitte.') : '');

export function reconstructHint(rc) {
  return [t('Diese Applikation ist nicht garantiert rekonstruierbar – angezeigte Werte und Zweige können vom Programmierten abweichen.'), ...reconstructReasons(rc)].join(' ');
}

export async function confirmReconstruct(products, key) {
  const p = importedByKey(products, key);
  if (!p?.reconstruct?.warn) return true;
  const reasons = reconstructReasons(p.reconstruct);
  const text = t('Die Applikation „{app}“ des Produkts „{product}“ ist nicht garantiert rekonstruierbar. Die Parameteransicht des Geräts kann von dem abweichen, was in das Gerät programmiert wurde.', { app: appLabel(p), product: p.name || p.key });
  return ask(text, {
    title: reconstructTitle(p.reconstruct), kind: 'warning', icon: 'alert-outline',
    content: reasons.length ? el('ul', 'msg-list', { 'data-reconstruct-reasons': '' }, ...reasons.map((r) => el('li', '', { text: r }))) : null,
    buttons: [{ label: t('Trotzdem hinzufügen'), value: true }, { label: t('Abbrechen'), value: false, primary: true }],
  });
}

const skipText = (reason) => ({
  noApplication: () => t('ohne Applikationsprogramm'),
  ap2: () => t('zweites Programm (AP2/PEI)'),
  noMask: () => t('ohne Maskenversion'),
  coupler: () => t('Koppler und Router werden nur als mitgelieferte Testprodukte nachgebildet'),
  noProfile: () => t('Maske ohne Gerätemodell in Virtual'),
  appMissing: () => t('Applikation fehlt in der Datei'),
})[reason]?.() ?? String(reason ?? '');

export function pickKnxprod() {
  return new Promise((resolve) => {
    const input = el('input', '', { type: 'file', accept: '.knxprod', hidden: true, 'data-knxprod-input': '' });
    const done = (file) => { input.remove(); resolve(file); };
    input.addEventListener('change', () => done(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => done(null));
    document.body.append(input);
    input.click();
  });
}

export async function importKnxprodFlow({ api, store, notify = null, pick = pickKnxprod }) {
  const file = await pick();
  if (!file) return 'cancelled';
  let r;
  try {
    r = await withProgress({ title: t('knxprod einlesen'), text: t('{name}: wird eingelesen …', { name: file.name }) }, async () => {
      const answer = await api.importKnxprod(file);
      await store.refreshProducts();
      return answer;
    });
  } catch (err) {
    await messageBox(errorDetail(err), { title: t('OpenKNX Virtual'), kind: 'error' });
    return 'failed';
  }
  const name = r.file?.name ?? file.name;
  const sha8 = String(r.file?.sha1 ?? '').slice(0, 8);
  const skipped = (store.state.products?.files ?? []).find((f) => f.sha8 === sha8)?.skipped ?? [];
  const n = r.products?.length ?? 0;
  const text = r.existing ? t('Die Datei „{name}“ war schon eingelesen ({count}).', { name, count: tn(n, '1 Produkt', '{n} Produkte') }) : t('„{name}“ eingelesen: {count}.', { name, count: tn(n, '1 Produkt', '{n} Produkte') });
  if (skipped.length) {
    const list = el('ul', 'msg-list', { 'data-skipped': '' }, ...skipped.map((s) => el('li', '', { text: `${s.name || s.productId}: ${skipText(s.reason)}` })));
    await ask(`${text} ${tn(skipped.length, '1 Eintrag wurde ausgelassen:', '{n} Einträge wurden ausgelassen:')}`, { title: t('OpenKNX Virtual'), kind: 'warning', icon: 'alert-outline', content: list, buttons: [{ label: t('OK'), value: true, primary: true }] });
  } else notify?.setStatus(text, 'note');
  return 'done';
}

export function removeErrorText(err, store) {
  if (err?.code !== 'inUse' || !Array.isArray(err.devices) || !err.text) return errorDetail(err);
  const names = err.devices.map((d) => { const e = store?.entry?.(d.key); return e ? entryLabel(e) : d.id ?? d.key; });
  return t(err.text, { ...(err.params ?? {}), devices: names.join(', ') });
}

export async function askRemoveKnxprod({ api, store, notify = null }) {
  const files = store.state.products?.files ?? [];
  if (!files.length) { await messageBox(t('Es sind keine eigenen knxprods eingelesen.'), { title: t('OpenKNX Virtual') }); return 'cancelled'; }
  const options = files.map((f) => ({ value: f.sha8, label: `${f.name} · ${tn(f.keys?.length ?? 0, '1 Produkt', '{n} Produkte')}${f.inUse ? ` · ${tn(f.inUse, '1 Gerät', '{n} Geräte')}` : ''}` }));
  const values = await createFormDialog(document.body, {
    title: t('Eingelesene knxprods'), icon: 'delete-outline', okLabel: t('Entfernen'), kind: 'danger',
    fields: [{ key: 'file', label: t('Datei'), type: 'select', value: options[0].value, options, search: false }],
    note: () => t('Entfernt wird die Kopie im Produktordner der Anlage, solange kein Gerät ein Produkt daraus nutzt.'),
  }).result;
  if (!values) return 'cancelled';
  const file = files.find((f) => f.sha8 === values.file);
  if (!file) return 'cancelled';
  if (!(await ask(t('Die eingelesene knxprod „{name}“ entfernen? Ihre Produkte stehen danach nicht mehr zur Wahl.', { name: file.name }), { title: t('knxprod entfernen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] }))) return 'cancelled';
  try {
    await api.removeKnxprodFile(file.sha8);
    await store.refreshProducts();
  } catch (err) {
    await messageBox(removeErrorText(err, store), { title: t('OpenKNX Virtual'), kind: 'error' });
    return 'failed';
  }
  notify?.setStatus(t('„{name}“ entfernt.', { name: file.name }), 'note');
  return 'done';
}
