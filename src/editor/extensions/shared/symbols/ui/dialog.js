import { el } from '../../../../../shared/ui/dom.js';
import { N_ } from '../../../../../shared/core/i18n.js';
import { t } from '../../../../../shared/ui/i18n.js';
import { createDialogFrame } from '../../../../../shared/ui/dialog-frame.js';
import { createSegmentSwitch } from '../../../../../shared/ui/segment-switch.js';
import { createPixelImage } from '../../../../../shared/ui/pixel-image.js';
import { FITS, DITHERS, convertToBitmap, isBlackWhite, resizeArea } from '../../image/convert.js';
import { SIZE, invertSymbol, toDeviceData, toGray, withCrc } from '../../../../core/symbol-format.js';
import { decodeImage } from './decode.js';

const FIT_LABELS = { fit: N_('Einpassen'), fill: N_('Füllen'), stretch: N_('Strecken') };
const FIT_ICONS = { fit: 'fit-to-screen-outline', fill: 'crop', stretch: 'arrow-expand-all' };
const DITHER_LABELS = { none: N_('Keine'), floyd: N_('Fehlerstreuung') };
const DEFAULT_CONV = Object.freeze({ fit: 'fit', mode: 'auto', value: 128, dither: 'none' });
const ORIGINAL_MAX = 512;

export const iconButton = (cls, icon, text) => el('button', cls, { type: 'button' }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text }));

function imageBox(caption) {
  const img = createPixelImage(null, { width: SIZE, height: SIZE, gray: null, mode: 'fit', label: caption });
  const frame = el('div', 'sym-img', {}, img.element);
  const cap = el('span', 'sym-img-cap', { text: caption });
  const element = el('figure', 'sym-figure', {}, frame, cap);
  return {
    element, img,
    show({ gray, width = SIZE, height = SIZE, state = '' } = {}) {
      frame.classList.toggle('is-custom', state === 'custom');
      frame.classList.toggle('is-empty', state === 'empty');
      img.update({ width, height, gray: gray ?? null });
    },
    caption(text) { cap.textContent = text; },
  };
}

function makeFrame({ title, bar, okText }) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const frame = createDialogFrame({ kind: 'question', size: 'm', title, bar, className: 'sym-dialog', enterSubmits: false, onCancel: () => done(null) });
  const done = (v) => { if (closed) return; closed = true; frame.close(); resolve(v); };
  const ok = iconButton('msg-btn is-primary', 'send', okText);
  const cancel = iconButton('msg-btn is-cancel', 'close', t('Abbrechen'));
  cancel.addEventListener('click', () => done(null));
  frame.setButtons([ok, cancel]);
  let tall = 0;
  const holdHeight = () => { const h = frame.body.offsetHeight; if (h > tall) { tall = h; frame.body.style.minHeight = `${h}px`; } };
  const resetHeight = () => { tall = 0; frame.body.style.minHeight = ''; };
  return { frame, ok, cancel, done, result, isClosed: () => closed, holdHeight, resetHeight };
}

async function pickFile(frame, accept) {
  return new Promise((res) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.hidden = true;
    input.addEventListener('change', () => { res(input.files?.[0] ?? null); input.remove(); });
    input.addEventListener('cancel', () => { res(null); input.remove(); });
    frame.dialog.append(input);
    input.click();
  });
}

export function openSymbolDialog({ title, sources = [], withFile = true, initial, source, preset = false, inverted = false, hint = '', symbolOf, current = null } = {}) {
  const st = { source: source ?? initial, inverted, src: null, name: '', conv: { ...DEFAULT_CONV }, error: '' };
  const hasFile = withFile;
  const { frame, ok, done, result, isClosed, holdHeight, resetHeight } = makeFrame({ title, bar: true, okText: t('Übernehmen') });
  let cache = null;

  const fileBtn = hasFile ? iconButton('tool-btn sym-set', 'account-circle-outline', t('Eigene Datei')) : null;
  const setBtns = sources.map((s) => {
    const b = iconButton('tool-btn sym-set', s.icon, s.label);
    b.addEventListener('click', () => { st.source = s.value; st.inverted = false; preset = false; st.src = null; st.name = ''; st.error = ''; resetHeight(); refresh(); });
    return b;
  });
  frame.bar.append(...(fileBtn ? [fileBtn] : []), ...setBtns);

  const hintEl = el('p', 'sym-hint', { text: hint });
  const cur = imageBox(t('Bisher'));
  const original = imageBox(t('Neu – Original'));
  const preview = imageBox(t('Neu'));
  const fileName = el('span', 'sym-file-name', { text: '' });
  const arrow = () => el('span', 'sym-arrow mdi mdi-arrow-right', { 'aria-hidden': 'true' });
  const arrowOriginal = arrow();
  const originalBox = el('div', 'sym-original', {}, original.element, fileName);
  const figures = el('div', 'sym-figures', {}, cur.element, arrow(), originalBox, arrowOriginal, preview.element);

  const row = (label, ...kids) => el('div', 'sym-row', {}, el('span', 'sym-row-label', { text: label }), ...kids);
  const fitSwitch = createSegmentSwitch(null, { ariaLabel: t('Anpassung'), value: st.conv.fit, segments: FITS.map((f) => ({ value: f, label: t(FIT_LABELS[f]), icon: FIT_ICONS[f] })), onChange: (v) => setConv({ fit: v }) });
  const slider = el('input', 'sym-slider', { type: 'range', min: '0', max: '255', step: '1', value: String(st.conv.value), 'aria-label': t('Schwelle') });
  const autoBox = el('input', 'form-check', { type: 'checkbox', id: 'sym-auto' });
  autoBox.checked = true;
  const autoLabel = el('label', 'sym-auto', { for: 'sym-auto' }, autoBox, el('span', '', { text: t('Automatisch') }));
  const ditherSwitch = createSegmentSwitch(null, { ariaLabel: t('Rasterung'), value: st.conv.dither, segments: DITHERS.map((d) => ({ value: d, label: t(DITHER_LABELS[d]) })), onChange: (v) => setConv({ dither: v }) });
  const rowThreshold = row(t('Schwelle'), slider, autoLabel);
  const rowDither = row(t('Rasterung'), ditherSwitch.element);
  const defaultBtn = iconButton('msg-btn', 'restore', t('Standard'));
  const convBox = el('div', 'sym-group', { role: 'group', 'aria-label': t('Umwandlung') }, el('div', 'sym-group-title', { text: t('Umwandlung') }),
    row(t('Anpassung'), fitSwitch.element), rowThreshold, rowDither, el('div', 'sym-group-foot', {}, defaultBtn));
  const invertBtn = iconButton('msg-btn sym-invert', 'invert-colors', t('Invertieren'));
  const errorEl = el('p', 'sym-error', { role: 'alert' });
  frame.body.append(hintEl, figures, convBox, invertBtn, errorEl);

  const bw = () => !!st.src && st.src.bw;
  const exact = () => bw() && st.src.width === SIZE && st.src.height === SIZE;
  function converted() {
    const { conv, src } = st;
    const key = `${conv.fit}|${bw() ? 'bw' : conv.mode}|${conv.value}|${bw() ? 'none' : conv.dither}`;
    if (cache?.src === src && cache.key === key) return cache;
    const r = convertToBitmap(src.gray, src.width, src.height, { fit: conv.fit, threshold: bw() ? 128 : conv.mode === 'auto' ? 'auto' : conv.value, dither: bw() ? 'none' : conv.dither });
    cache = { src, key, data: withCrc(toDeviceData(r.gray)), threshold: r.threshold };
    return cache;
  }
  function base() {
    if (st.source === 'file') return st.src ? converted().data : initial === 'file' ? current : null;
    return symbolOf(st.source);
  }
  const output = () => { const b = base(); return b ? (st.inverted ? invertSymbol(b) : b) : null; };
  const ready = () => (st.source === 'file' ? !!st.src || (st.inverted && initial === 'file') : st.source !== initial || preset || st.inverted);

  function setConv(patch) {
    st.conv = { ...st.conv, ...patch };
    refresh();
  }

  let shownSrc = null;
  function showOriginal() {
    const src = st.src;
    if (shownSrc === src) return;
    shownSrc = src;
    const big = Math.max(src.width, src.height);
    if (big <= ORIGINAL_MAX) { original.show({ gray: src.gray, width: src.width, height: src.height }); return; }
    const k = ORIGINAL_MAX / big;
    const w = Math.max(1, Math.round(src.width * k));
    const h = Math.max(1, Math.round(src.height * k));
    original.show({ gray: Uint8Array.from(resizeArea(src.gray, src.width, src.height, 0, 0, src.width, src.height, w, h), Math.round), width: w, height: h });
  }

  function refresh() {
    const file = st.source === 'file';
    const converting = file && !!st.src;
    const showOrig = converting && !bw();
    hintEl.hidden = !hint;
    originalBox.hidden = !showOrig;
    arrowOriginal.hidden = !showOrig;
    preview.caption(showOrig ? t('Neu – umgewandelt') : t('Neu'));
    convBox.hidden = !converting || exact();
    rowThreshold.hidden = bw();
    rowDither.hidden = bw();
    fileName.textContent = st.name;
    if (showOrig) showOriginal();
    const auto = st.conv.mode === 'auto';
    if (converting && !bw() && auto) slider.value = String(converted().threshold); else slider.value = String(st.conv.value);
    autoBox.checked = auto;
    defaultBtn.disabled = st.conv.fit === DEFAULT_CONV.fit && auto && st.conv.dither === DEFAULT_CONV.dither;
    const out = output();
    preview.show(out ? { gray: toGray(out), state: 'custom' } : { state: 'empty' });
    invertBtn.disabled = !base();
    ok.disabled = !ready() || !out;
    errorEl.textContent = st.error;
    errorEl.hidden = !st.error;
    holdHeight();
  }

  cur.show(current ? { gray: toGray(current) } : {});
  slider.addEventListener('input', () => { const v = Number(slider.value); if (Number.isFinite(v)) { st.conv = { ...st.conv, mode: 'fixed', value: Math.min(255, Math.max(0, Math.round(v))) }; refresh(); } });
  autoBox.addEventListener('change', () => {
    if (autoBox.checked) setConv({ mode: 'auto' });
    else setConv({ mode: 'fixed', value: st.src && !bw() ? converted().threshold : st.conv.value });
  });
  defaultBtn.addEventListener('click', () => { st.conv = { ...DEFAULT_CONV }; refresh(); });
  invertBtn.addEventListener('click', () => { if (!base()) return; st.inverted = !st.inverted; refresh(); });
  ok.addEventListener('click', () => { const out = output(); if (out && ready()) done({ source: st.source, inverted: st.inverted, data: out }); });
  fileBtn?.addEventListener('click', async () => {
    const file = await pickFile(frame, 'image/*,.bmp');
    if (!file || isClosed()) return;
    try {
      const img = await decodeImage(file);
      st.src = { width: img.width, height: img.height, gray: img.gray, bw: isBlackWhite(img.gray) };
      st.name = file.name ?? '';
      st.source = 'file';
      st.inverted = false;
      st.conv = { ...DEFAULT_CONV };
      st.error = '';
    } catch { st.error = t('Die Datei konnte nicht als Bild gelesen werden.'); }
    refresh();
  });

  frame.open(document.body);
  refresh();
  frame.dialog.setAttribute('tabindex', '-1');
  frame.dialog.focus?.();
  return result;
}

export function openZipDialog({ title } = {}) {
  const { frame, ok, done, result, isClosed } = makeFrame({ title, bar: false, okText: t('Übernehmen') });
  let bytes = null;
  const choose = iconButton('msg-btn', 'folder-open-outline', t('Zip wählen…'));
  const name = el('span', 'sym-file-name', { text: '' });
  frame.body.append(el('div', 'sym-zip', {}, choose, name));
  ok.disabled = true;
  choose.addEventListener('click', async () => {
    const file = await pickFile(frame, '.zip');
    if (!file || isClosed()) return;
    bytes = new Uint8Array(await file.arrayBuffer());
    name.textContent = file.name ?? '';
    ok.disabled = false;
  });
  ok.addEventListener('click', () => { if (bytes) done(bytes); });
  frame.open(document.body);
  choose.focus();
  return result;
}
