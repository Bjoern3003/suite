import { el } from '../../../shared/ui/dom.js';
import { uiSelect, labelSelect } from '../../../shared/ui/ui-select.js';
import { t } from '../../../shared/ui/i18n.js';
import { errorText as apiErrorText } from '../labels.js';
import { bestVariantsOf, variantOf, variantLabel, normalizeVariant } from '../../catalog/model/variant.mjs';
import { zipParts } from '../../catalog/model/zip-name.mjs';
import { parseVersion, compareVersion, normalizeAppId } from '../../../shared/core/openknx-catalog-model.js';
import { appIcon, repoKey, favKey, impApp, importKey, importVersion, groupApps } from '../catalog-groups.js';
import { sizeText } from './flash-model.js';
import { catalogOf, defaultApp, zipAssets, fileChoices, deviceChipOf, firmwareChipOf, chipName, zipFits, appFits, versionText } from './flash-catalog.js';

export function createFlashSource({ store, firmware = null, runningFirmware = null, reportedChips = [], deviceId = null, getWays, getWay, setWay, onChange, onPick, onReset, onMode = () => {} }) {
  const cat = { model: null, mode: 'catalog', entry: '', imported: false, impKey: '', app: null, appKnown: false, runningPre: false, release: null, asset: null, state: 'idle' , serverWait: null , progress: null, files: [], file: '', info: null, error: '', loadError: '', variant: '', importing: null, importError: '' };
  let fw = firmware;
  let runFw = runningFirmware;
  let touched = false;
  let defaultHit = null;
  let cachedUrls = null;
  const archsByUrl = new Map();
  const archsByImport = new Map();
  const last = { catalog: null, import: null };
  let run = 0;
  let destroyed = false;
  let selSeq = 0;
  let load = null;
  let imp = null;
  const zipInput = el('input', 'flash-zip-input', { type: 'file', accept: '.zip', hidden: true, tabindex: '-1' });
  zipInput.addEventListener('change', () => { const f = zipInput.files?.[0]; zipInput.value = ''; if (f) importZip(f); });

  const firmwareImports = () => (store.state?.imports ?? []).filter((i) => i.hasFirmware);
  const importAsset = (i) => ({ name: i.name, size: i.size, sha256: i.sha256 ?? null, url: null, import: importKey(i) });
  const hasZip = (app) => app.releases.some((r) => zipAssets(r).length);
  const importOf = (key) => firmwareImports().find((i) => importKey(i) === key) ?? null;

  const unique = (items) => items.map((x) => (items.filter((y) => y.base === x.base).length > 1 && x.name ? `${x.base} (${x.name})` : x.base));
  function importLabels() {
    const list = firmwareImports();
    const items = list.map((i) => {
      const v = importVersion(i);
      const variant = zipParts(i.name, i.appName)?.variant;
      return { name: i.name, base: v ? `${impApp(i)} ${versionText(v)}${variant ? ` – ${variant}` : ''}` : i.name };
    });
    const labels = unique(items);
    return new Map(list.map((i, n) => [importKey(i), labels[n]]));
  }

  const firmwareChip = () => {
    const want = normalizeAppId(runFw);
    if (!want) return null;
    const hit = cat.model ? defaultApp(cat.model, runFw) : null;
    const lists = hit ? hit.app.releases.flatMap((r) => zipAssets(r)).map((a) => archsByUrl.get(a.url)) : [];
    for (const i of firmwareImports()) if ((i.appIds ?? []).some((id) => normalizeAppId(id) === want)) lists.push(archsByImport.get(importKey(i)));
    return firmwareChipOf(lists);
  };
  const deviceChip = () => deviceChipOf(getWays(), { reported: reportedChips, firmwareChip: firmwareChip() });
  const fitOf = (asset, chip) => zipFits(asset?.import ? archsByImport.get(asset.import) : archsByUrl.get(asset?.url), chip);
  const appFit = (app, chip) => appFits(app.releases.flatMap((r) => zipAssets(r)).map((a) => fitOf(a, chip)));
  const noFirmware = (chip) => ({ disabled: true, title: t('Keine Firmware für {chip}', { chip: chipName(chip) }) });
  const noteArchs = (asset, files) => {
    const archs = files.map((f) => f.arch ?? null);
    if (asset.import) archsByImport.set(asset.import, archs); else if (asset.url) archsByUrl.set(asset.url, archs);
  };

  const offStore = store.on?.((e) => {
    if (e.kind === 'loaded' && cat.asset && !cat.asset.import && cat.asset.url) {
      const now = store.state?.assetLoads?.get(cat.asset.url);
      if (now && cat.state !== 'loading' && cat.state !== 'ready' && cat.state !== 'reading') loadAsset();
      else if (!now && cat.serverWait != null) loadAsset();
      return;
    }
    if (e.kind !== 'assetload' || !e.event?.url) return;
    if (cat.serverWait != null && cat.asset && e.event.url === cat.asset.url && (e.event.phase === 'done' || e.event.phase === 'error' || e.event.phase === 'removed')) {
      cat.serverWait = null;
      if (e.event.phase === 'done') { cachedUrls?.add(e.event.url); loadAsset(); } else { cat.state = 'idle'; cat.progress = null; if (e.event.phase === 'error') { cat.loadError = apiErrorText({ code: e.event.error, text: e.event.text, params: e.event.params }); cachedUrls?.delete(e.event.url); } onChange(); }
      return;
    }
    if (e.event.phase === 'done') cachedUrls?.add(e.event.url);
    if (e.event.phase === 'removed') { cachedUrls?.delete(e.event.url); archsByUrl.delete(e.event.url); }
    if (cat.asset && e.event.url === cat.asset.url && cat.state === 'loading' && e.event.phase !== 'done') { cat.progress = e.event; paintLoad(); }
  }) ?? (() => {});

  const variantList = () => {
    const set = new Set();
    const chip = deviceChip();
    for (const w of getWays()) for (const x of fileChoices(cat.files, w, deviceId, chip).list) set.add(x.variant);
    return [...set];
  };
  const fileFor = (way, variant, chip = deviceChip()) => fileChoices(cat.files, way, deviceId, chip).list.find((x) => x.variant === variant) ?? null;
  const shownWays = () => { if (!(cat.state === 'ready' && cat.variant)) return getWays(); const chip = deviceChip(); return getWays().filter((w) => fileFor(w, cat.variant, chip)); };
  const bestOf = (vs) => { const b = bestVariantsOf(cat.files.filter((f) => vs.includes(variantOf(f))), deviceId); return b.length === 1 ? b[0] : null; };
  const knownVariants = () => {
    const set = new Set();
    const chip = deviceChip();
    for (const w of getWays()) for (const v of fileChoices(cat.files, w, deviceId, chip).variant.variants ?? []) set.add(v);
    return [...set];
  };

  async function settle() {
    const before = cat.variant;
    const vs = variantList();
    if (!(cat.manual === true && vs.includes(cat.variant))) {
      const known = knownVariants();
      let auto = null;
      if (known.length <= 1) auto = vs.length === 1 ? vs[0] : null;
      else { const b = bestOf(known); auto = b && vs.includes(b) ? b : null; }
      cat.variant = auto ?? '';
    }
    if (cat.variant !== before) cat.manual = false;
    const shown = shownWays();
    if (cat.variant && shown.length && !shown.includes(getWay())) setWay(shown[0]);
    onChange();
    await pickFile();
  }
  async function pickFile() {
    const f = cat.variant && getWay() ? fileFor(getWay(), cat.variant) : null;
    if (!f) { cat.file = ''; onReset(); onChange(); return; }
    await selectFile(f.name);
  }

  const runningId = () => (cat.appKnown ? normalizeAppId(fw) : null);
  const defaultRelease = (app) => {
    const all = app?.releases ?? [];
    const want = runningId();
    const own = want ? all.filter((r) => (r.appIds ?? []).some((a) => a.appId === want)) : [];
    const list = own.length ? own : all;
    const pre = cat.appKnown && cat.runningPre;
    return list.find((r) => (pre || !r.prerelease) && r.parts) ?? list.find((r) => pre || !r.prerelease) ?? list[0] ?? null;
  };
  const runningVariant = () => {
    const want = normalizeAppId(fw);
    if (!want || !defaultHit) return '';
    const seen = new Set(defaultHit.app.releases.flatMap((r) => r.assets).filter((x) => x.appId === want).map((x) => normalizeVariant(zipParts(x.name, defaultHit.app.repository)?.variant ?? '')));
    return seen.size === 1 ? [...seen][0] : '';
  };

  function defaultImport() {
    const want = normalizeAppId(fw);
    if (!want) return { found: false, key: '' };
    const hits = firmwareImports().filter((i) => (i.appIds ?? []).some((id) => normalizeAppId(id) === want));
    if (!hits.length) return { found: false, key: '' };
    const parts = (i) => parseVersion(importVersion(i))?.parts ?? null;
    const newest = hits.reduce((best, i) => (best === null || (compareVersion(parts(i), parts(best)) ?? 0) > 0 ? i : best), null);
    const top = hits.filter((i) => (compareVersion(parts(i), parts(newest)) ?? (i === newest ? 0 : 1)) === 0);
    if (top.length === 1) return { found: true, key: `imp:${importKey(top[0])}` };
    const running = runningVariant();
    const match = running ? top.filter((i) => normalizeVariant(zipParts(i.name, i.appName)?.variant ?? '') === running) : [];
    return { found: true, key: match.length === 1 ? `imp:${importKey(match[0])}` : '' };
  }
  const defaultKey = (mode) => (mode === 'import' ? defaultImport().key : defaultHit && hasZip(defaultHit.app) ? repoKey(defaultHit.app.key) : '');

  async function init() {
    cat.error = '';
    let state = store.state?.catalog;
    if (!state?.releases) { try { await store.loadCatalog?.(); state = store.state?.catalog; } catch (e) { cat.error = apiErrorText(e); } }
    await Promise.allSettled([Promise.resolve().then(() => store.loadImports?.()), Promise.resolve().then(() => store.loadFavorites?.())]);
    loadArchs();
    try { const r = await store.catalogAssetStates?.(); if (Array.isArray(r?.cached)) cachedUrls = new Set([...r.cached, ...(cachedUrls ?? [])]); } catch { }
    if (destroyed) return;
    cat.model = catalogOf(state);
    if (!cat.model) cat.error ||= t('Der Katalog ist nicht geladen. Bitte im Reiter „Katalog“ aktualisieren.');
    defaultHit = cat.model ? defaultApp(cat.model, fw) : null;
    if (touched || cat.entry) { onChange(); return; }
    await preselect();
  }
  let archRun = 0;
  function loadArchs() {
    const mine = ++archRun;
    Promise.resolve().then(() => store.catalogAssetStates?.({ archs: true })).then((r) => {
      if (mine !== archRun || destroyed) return;
      if (Array.isArray(r?.cached)) cachedUrls = new Set([...r.cached, ...(cachedUrls ?? [])]);
      for (const [url, list] of Object.entries(r?.archs ?? {})) if (Array.isArray(list) && !archsByUrl.has(url)) archsByUrl.set(url, list);
      for (const [sha, list] of Object.entries(r?.importArchs ?? {})) if (Array.isArray(list) && !archsByImport.has(sha)) archsByImport.set(sha, list);
      onChange();
    }, () => {});
  }
  async function preselect() {
    if (!(defaultHit && hasZip(defaultHit.app))) {
      const di = defaultImport();
      if (di.found) { switchMode('import', false); await chooseEntry(di.key); return; }
    }
    switchMode('catalog', false);
    await chooseEntry(defaultKey('catalog'));
  }

  function clearAsset() {
    run += 1;
    Object.assign(cat, { entry: '', imported: false, impKey: '', app: null, appKnown: false, release: null, asset: null, state: 'idle', files: [], file: '', info: null, progress: null, loadError: '', variant: '', manual: false });
  }
  function switchMode(mode, byUser) {
    if (cat.mode === mode) return false;
    if (cat.mode !== 'file') last[cat.mode] = cat.entry;
    cat.mode = mode;
    clearAsset();
    onReset();
    if (!byUser) onMode(mode);
    return true;
  }
  async function setMode(mode) {
    touched = true;
    if (!switchMode(mode, true)) return;
    onChange();
    if (mode === 'file') return;
    await chooseEntry(last[mode] || defaultKey(mode));
  }

  function setAsset(asset) {
    run += 1;
    cat.asset = asset;
    cat.serverWait = null;
    cat.state = 'idle'; cat.files = []; cat.file = ''; cat.info = null; cat.progress = null; cat.loadError = '';
    onReset();
    onChange();
    return asset ? loadAsset() : Promise.resolve();
  }
  const entryKeyOf = (r, a) => `${r.tag}|${a?.name ?? ''}`;
  function releaseEntries(app) {
    const items = [];
    for (const r of app?.releases ?? []) {
      const zips = zipAssets(r);
      if (!zips.length) { items.push({ release: r, asset: null, variant: '', name: '', base: versionText(r.version ?? r.tag) }); continue; }
      for (const a of zips) {
        const p = zipParts(a.name, app.repository);
        items.push({ release: r, asset: a, variant: normalizeVariant(p?.variant ?? ''), name: a.name, base: `${versionText(p?.version ?? r.version ?? r.tag)}${p?.variant ? ` – ${p.variant}` : ''}` });
      }
    }
    const labels = unique(items);
    return items.map((x, i) => ({ key: entryKeyOf(x.release, x.asset), release: x.release, asset: x.asset, variant: x.variant, label: `${labels[i]}${(x.asset?.prerelease ?? x.release.prerelease) ? ` (${t('Vorabversion')})` : ''}` }));
  }
  function defaultEntry(app) {
    const r = defaultRelease(app);
    if (!r) return null;
    const list = releaseEntries(app).filter((e) => e.release === r);
    if (list.length <= 1) return list[0] ?? null;
    const want = runningId();
    const byId = want ? list.filter((e) => e.asset?.appId === want) : [];
    if (byId.length === 1) return byId[0];
    const running = cat.appKnown ? runningVariant() : '';
    const hit = running ? list.filter((e) => e.variant === running) : [];
    return hit.length === 1 ? hit[0] : null;
  }
  const pickEntry = (e) => { cat.release = e?.release ?? null; return setAsset(e?.asset ?? null); };

  function cachedNow(asset) {
    if (asset.import) return true;
    return cachedUrls ? cachedUrls.has(asset.url) : null;
  }
  const showLoading = (asset) => { cat.state = 'loading'; cat.progress = store.state?.assetLoads?.get(asset.url) ?? { phase: 'download', done: 0, total: asset.size ?? 0 }; onChange(); };

  async function loadAsset() {
    const asset = cat.asset;
    if (!asset) return;
    const mine = ++run;
    cat.loadError = '';
    let cached = cachedNow(asset);
    if (cached === null) {
      cat.state = 'reading';
      try { cached = (await store.catalogAssetState?.(asset.url))?.cached === true; } catch { cached = false; }
      if (mine !== run || destroyed) return;
    }
    if (cached) cat.state = 'reading'; else showLoading(asset);
    if (!cached && !asset.import && store.state?.assetLoads?.has(asset.url)) { cat.serverWait = mine; return; }
    cat.serverWait = null;
    try {
      const r = await store.catalogAsset(asset.import ? { import: asset.import } : { url: asset.url, sha256: asset.sha256, ...(cached ? { cachedOnly: true } : {}) });
      if (mine !== run || destroyed) return;
      cat.files = r.files ?? [];
      noteArchs(asset, cat.files);
      cat.info = { sha256: r.sha256, verified: r.verified === true, cached: r.cached === true };
      cat.state = 'ready';
      if (asset.url) cachedUrls?.add(asset.url);
      await settle();
    } catch (e) {
      if (mine !== run || destroyed) return;
      if (asset.url) cachedUrls?.delete(asset.url);
      cat.state = 'idle';
      cat.loadError = apiErrorText(e);
      onChange();
    }
  }

  async function selectFile(name) {
    cat.file = name;
    if (!name) { onReset(); onChange(); return; }
    const entry = cat.files.find((x) => x.name === name);
    const asset = cat.asset;
    onChange();
    await onPick({ name: entry?.base ?? name, catalog: { ...(asset.import ? { import: asset.import } : { url: asset.url }), sha256: cat.info?.sha256 ?? asset.sha256, file: name } });
  }

  async function chooseEntry(key) {
    key = String(key ?? '');
    cat.entry = key;
    cat.imported = key.startsWith('imp:');
    cat.impKey = cat.imported ? key.slice(4) : '';
    cat.app = cat.imported || !key ? null : cat.model?.appOfKey(key.slice(key.indexOf(':') + 1)) ?? null;
    cat.appKnown = Boolean(cat.app) && cat.app === defaultHit?.app;
    cat.release = null;
    cat.variant = ''; cat.manual = false;
    if (cat.imported) { const i = importOf(cat.impKey); await setAsset(i ? importAsset(i) : null); return; }
    await pickEntry(defaultEntry(cat.app));
  }
  const selectEntry = (key) => { touched = true; return chooseEntry(key); };
  function suggest(number) {
    const fresh = Boolean(number) && !runFw;
    if (fresh) runFw = number;
    if (!number || fw || destroyed) { if (fresh && !destroyed) onChange(); return; }
    fw = number;
    if (touched) { onChange(); return; }
    if (!cat.model || cat.entry) return;
    defaultHit = defaultApp(cat.model, fw);
    preselect();
  }
  function observe(number) {
    const n = normalizeAppId(number);
    if (!n || destroyed) return;
    const same = normalizeAppId(fw) === n && normalizeAppId(runFw) === n;
    const changedApp = normalizeAppId(fw) !== n;
    fw = number;
    runFw = number;
    if (same) return;
    if (touched || cat.manual === true || !cat.model || !changedApp) { onChange(); return; }
    defaultHit = defaultApp(cat.model, fw);
    preselect();
  }
  const selectVersion = (key) => pickEntry(releaseEntries(cat.app).find((e) => e.key === key) ?? null);
  function clearVariant() { cat.variant = ''; cat.manual = false; cat.file = ''; onReset(); onChange(); }
  const selectVariant = (name) => { cat.variant = name; cat.manual = Boolean(name); return settle(); };
  const refilter = () => (cat.state === 'ready' ? pickFile() : Promise.resolve());
  const variantManual = () => cat.state === 'ready' && cat.manual === true && Boolean(cat.variant);

  async function importZip(file) {
    if (!file || cat.importing || destroyed || typeof store.importZip !== 'function') return;
    touched = true;
    const total = Number(file.size) || 0;
    cat.importing = { done: 0, total };
    cat.importError = '';
    onChange();
    try {
      const entry = await store.importZip(file, file.name, (fraction) => { if (!cat.importing) return; cat.importing.done = Math.round(Math.min(1, Math.max(0, fraction)) * total); paintImport(); });
      if (destroyed) return;
      cat.importing = null;
      if (entry && !entry.hasFirmware) { cat.importError = t('Das Zip ist importiert, enthält aber keine Firmware.'); onChange(); return; }
      if (entry) archsByImport.delete(importKey(entry));
      if (cat.mode !== 'import') { onChange(); return; }
      if (entry) await chooseEntry(`imp:${importKey(entry)}`); else onChange();
    } catch (e) {
      if (destroyed) return;
      cat.importing = null;
      cat.importError = importReason(e);
      onChange();
    }
  }
  const importReason = (e) => (e?.code === 'tooLarge' || e?.status === 413 ? t('Die Datei ist zu groß für den Import.')
    : e?.code === 'badZip' ? t('Die Datei ist kein gültiges Zip-Archiv.')
      : e?.code === 'noContent' ? t('Das Zip enthält weder eine Applikation noch Firmware.')
        : e?.status === 415 ? t('Der Server hat die Datei nicht angenommen (falscher Dateityp).')
          : e?.code === 'storeBusy' && !e.text ? t('Die Ablage des Katalogs ist gerade nicht lesbar. Es wurde nichts geändert.') : apiErrorText(e));

  const select = (label, value, options, onSel, extra = {}, error = '') => {
    const id = `flash-sel-${++selSeq}`;
    const sel = uiSelect(`ui-select form-select${error ? ' is-invalid' : ''}`, { id, ...extra }, options.map((o) => ({ value: o.value, label: o.text, ...(o.group ? { group: o.group } : {}), ...(o.icon ? { icon: o.icon } : {}), ...(o.title ? { title: o.title } : {}), ...(o.disabled ? { disabled: true } : {}) })));
    sel.value = value;
    sel.addEventListener('change', () => onSel(sel.value));
    const lab = el('label', 'form-label', { for: id, text: label });
    labelSelect(lab, sel);
    return el('div', 'form-field', {}, lab, sel, ...(error ? [el('div', 'form-error', { role: 'alert', 'data-role': 'import-error', text: error })] : []));
  };
  const bar = (role) => {
    const fill = el('div', 'import-bar-fill');
    const count = el('div', 'flash-progress-line', { 'data-role': `${role}-line` });
    return { fill, count, node: el('div', 'flash-progress', { 'data-role': role }, el('div', 'import-bar', {}, fill), count) };
  };
  const paintBar = (b, done, total) => {
    b.fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
    b.count.textContent = total ? `${Math.round((done / total) * 100)} % · ${t('{done} von {total}', { done: sizeText(done ?? 0), total: sizeText(total) })}` : '';
  };

  function paintLoad(force = false) {
    if (!load || (!force && !load.fill.isConnected)) return;
    paintBar(load, cat.progress?.done ?? 0, cat.progress?.total ?? 0);
  }
  function paintImport(force = false) {
    if (!imp || !cat.importing || (!force && !imp.fill.isConnected)) return;
    paintBar(imp, cat.importing.done, cat.importing.total);
  }

  function hardwareField(out) {
    if (cat.state === 'loading') {
      load = bar('cat-progress');
      paintLoad(true);
      const known = Boolean(cat.progress?.total);
      out.push(el('div', 'flash-loading', { 'data-role': 'cat-loading' }, ...(known ? [] : [el('span', 'mdi mdi-loading mdi-spin', { 'aria-hidden': 'true' })]), el('span', '', { text: t('Release wird geladen …') })), load.node);
    } else if (cat.loadError) {
      const retry = el('button', 'msg-btn', { type: 'button', 'data-action': 'cat-retry', text: t('Erneut versuchen') });
      retry.addEventListener('click', loadAsset);
      out.push(el('p', 'flash-reject', { role: 'alert', 'data-role': 'cat-error', text: cat.loadError }), el('div', 'flash-file', {}, retry));
    } else if (cat.state === 'ready') {
      const vs = variantList();
      if (!vs.length) { out.push(el('p', 'flash-reject', { role: 'alert', 'data-role': 'cat-nofit', text: cat.files.length ? t('Im Paket liegt keine Datei, die zum gewählten Weg passt.') : t('Im Paket liegen keine Firmware-Dateien (.uf2, .bin).') })); return; }
      out.push(select(t('Firmware (Gerät)'), cat.variant, [{ value: '', text: t('– bitte wählen –') }, ...vs.map((v) => ({ value: v, text: variantLabel(cat.files.find((f) => variantOf(f) === v)) || v }))], selectVariant, { 'data-role': 'cat-file' }));
    }
  }

  function entryOptions(chip) {
    if (!cat.model) return [];
    const icon = (name) => () => el('span', `mdi mdi-${name}`, { 'aria-hidden': 'true' });
    const g = groupApps(cat.model, { favorites: store.state?.favorites ?? [], imports: [], hit: hasZip });
    const apps = (list, group, keyFn) => list.map((a) => ({ value: keyFn(a.key), text: a.label ?? a.key, group, icon: icon(appIcon(a)), ...(appFit(a, chip) === false ? noFirmware(chip) : { title: a.description || undefined }) }));
    return [...apps(g.favorites, t('Favoriten'), favKey), ...g.categories.flatMap((c) => apps(c.items, c.label, repoKey))];
  }

  function catalogParts() {
    const chip = deviceChip();
    const out = [select(t('Applikation'), cat.entry, [{ value: '', text: t('– bitte wählen –') }, ...entryOptions(chip)], selectEntry, { 'data-role': 'cat-app' })];
    if (cat.error && !cat.model) return [...out, el('p', 'flash-reject', { role: 'alert', 'data-role': 'cat-error', text: cat.error })];
    if (!cat.model) return [...out, el('p', 'flash-info', { text: t('Der Katalog wird geladen …') })];
    if (!cat.entry) { if (!defaultHit && fw) out.push(el('p', 'flash-info', { text: t('Zu dieser Firmware-Nummer gibt es keine Applikation im Katalog – bitte eine wählen.') })); return out; }
    const entries = releaseEntries(cat.app);
    const cur = cat.release ? entryKeyOf(cat.release, cat.asset) : '';
    const versions = [...(cur ? [] : [{ value: '', text: t('– bitte wählen –') }]), ...entries.map((e) => ({ value: e.key, text: e.label, ...(e.asset && fitOf(e.asset, chip) === false ? noFirmware(chip) : {}) }))];
    out.push(select(t('Release'), cur, versions, selectVersion, { 'data-role': 'cat-release' }));
    if (cat.release && !cat.asset) out.push(el('p', 'flash-info', { text: t('Dieses Release hat kein Zip-Paket.') }));
    if (cat.asset) hardwareField(out);
    return out;
  }

  function importParts() {
    const labels = importLabels();
    const chip = deviceChip();
    const options = firmwareImports().map((i) => ({ value: `imp:${importKey(i)}`, text: labels.get(importKey(i)), ...(fitOf(importAsset(i), chip) === false ? noFirmware(chip) : {}) }));
    const field = select(t('Paket'), cat.entry, [...(cat.entry ? [] : [{ value: '', text: t('– bitte wählen –') }]), ...options], selectEntry, { 'data-role': 'imp-package' }, cat.importError);
    const btn = el('button', 'msg-btn', { type: 'button', 'data-action': 'import-zip', text: t('Zip importieren …') });
    btn.disabled = Boolean(cat.importing) || typeof store.importZip !== 'function';
    btn.addEventListener('click', () => { if (!cat.importing) zipInput.click(); });
    const out = [el('div', 'flash-row', {}, field, btn), zipInput];
    if (cat.importing) { imp = bar('imp-progress'); paintImport(true); out.push(imp.node); return out; }
    if (cat.asset) hardwareField(out);
    return out;
  }

  function parts() {
    if (cat.mode === 'import') return importParts();
    if (cat.mode === 'catalog') return catalogParts();
    return [];
  }

  function target() {
    if (cat.imported) {
      const i = importOf(cat.impKey);
      const version = i ? importVersion(i) : null;
      return i ? { app: version ? impApp(i) : i.name, version: version ? versionText(version) : '', raw: version ?? '', parts: parseVersion(version)?.parts ?? null } : null;
    }
    if (!cat.app) return null;
    const raw = cat.release?.version ?? cat.release?.tag ?? '';
    return { app: cat.app.label ?? cat.app.key, version: raw ? versionText(raw) : '', raw, parts: cat.release?.parts ?? null };
  }

  function summary() {
    if (cat.imported) {
      const i = importOf(cat.impKey);
      if (!i) return '';
      const v = importVersion(i);
      const variant = zipParts(i.name, i.appName)?.variant;
      return v ? `${impApp(i)} ${versionText(v)}${variant ? ` – ${variant}` : ''}` : i.name;
    }
    if (!cat.app) return '';
    const p = cat.asset ? zipParts(cat.asset.name, cat.app.repository) : null;
    const v = versionText(p?.version ?? cat.release?.version ?? cat.release?.tag ?? '');
    return `${cat.app.label ?? cat.app.key}${v ? ` ${v}` : ''}${p?.variant ? ` – ${p.variant}` : ''}`;
  }

  function exportRef() {
    if (cat.imported) { const i = importOf(cat.impKey); return i ? { ref: { import: cat.impKey }, fileName: i.name } : null; }
    return cat.app && cat.release && cat.asset ? { ref: { key: cat.app.key, tag: cat.release.tag, asset: cat.asset.name }, fileName: cat.asset.name } : null;
  }

  function hasAppNumber(number) {
    const want = normalizeAppId(number);
    if (!want) return null;
    const ids = cat.imported ? importOf(cat.impKey)?.appIds : cat.app?.appIds?.map((a) => a.appId);
    const list = (ids ?? []).map(normalizeAppId).filter(Boolean);
    return list.length ? list.includes(want) : null;
  }

  function running() {
    const number = normalizeAppId(fw);
    if (!number) return { name: null, number: null };
    const hit = cat.model ? defaultApp(cat.model, fw) : null;
    const imp = hit ? null : firmwareImports().find((i) => (i.appIds ?? []).some((id) => normalizeAppId(id) === number));
    return { name: hit?.app?.label ?? (imp ? impApp(imp) : null), number };
  }

  return {
    cat, init, parts, running, summary, exportRef, hasAppNumber, mode: () => cat.mode, setMode, selectEntry, suggest, observe, targetFirmware: () => (cat.appKnown ? fw : null), selectVersion, loadAsset, selectVariant, selectFile, refilter, shownWays, variantManual, clearVariant, target,
    importZip, importing: () => Boolean(cat.importing), entryKey: () => cat.entry, deviceChip, destroy() { destroyed = true; run += 1; archRun += 1; offStore(); },
  };
}
