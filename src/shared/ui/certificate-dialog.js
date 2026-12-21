import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { parseCertificate, certificateGroups, certificateText, certificateFromQrText, CERTIFICATE_GROUPS } from '../core/device-security.js';
import { decodeBarcode } from '../core/barcode-decode.js';
import { serialText } from '../core/project-info.js';
import { createDialogFrame } from './dialog-frame.js';

const ids = { n: 0 };
const SCAN_MS = 100;
const MAX_EDGE = 1920;

function grabFrame(video) {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const k = Math.min(1, MAX_EDGE / Math.max(w, h));
  const width = Math.round(w * k);
  const height = Math.round(h * k);
  const canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

export function browserCamera({ grab = grabFrame } = {}) {
  const media = () => globalThis.navigator?.mediaDevices;
  return {
    supported: () => typeof media()?.getUserMedia === 'function',
    async start(video) {
      const stream = await media().getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      video.srcObject = stream;
      await video.play?.();
      return () => { for (const tr of stream.getTracks()) tr.stop(); video.srcObject = null; };
    },
    async detect(video) {
      const frame = grab(video);
      const code = frame && decodeBarcode(frame);
      return code ? [code.text] : [];
    },
  };
}

export function createCertificateDialog(host, { device = '', serial = null, existing = false, replacing = false, known, camera = browserCamera(), adding = false, assignedTo, onClose } = {}) {
  let props = { device, serial, existing, known, assignedTo, onClose };
  let takeOver = false;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let stopCamera = null;
  let timer = null;

  const id = `certificate-${++ids.n}`;
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: replacing ? t('Gerätezertifikat ersetzen') : t('Gerätezertifikat hinzufügen'), icon: 'qrcode', text: true, className: 'certificate-dialog', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const deviceEl = el('div', 'certificate-sub', { 'data-part': 'device' });
  const serialEl = el('div', 'certificate-sub', { 'data-part': 'serial' });
  const subs = el('div', 'certificate-subs', {}, deviceEl, serialEl);
  const intro = el('p', 'certificate-intro', { text: `${t('Dieses Gerät unterstützt gesicherte Inbetriebnahme.')}\n${t('Wenn Sie das Zertifikat vorliegen haben, können Sie jetzt den QR-Code scannen oder ihn eingeben.')}` });
  const video = el('video', 'certificate-video', { muted: '', playsinline: '', 'aria-hidden': 'true' });
  video.muted = true;
  const cameraBox = el('div', 'certificate-camera', {}, video, el('span', 'certificate-frame', { 'aria-hidden': 'true' }));
  const cameraNote = el('div', 'certificate-camera-note');
  const inputs = Array.from({ length: CERTIFICATE_GROUPS }, (_, i) => el('input', 'certificate-part', {
    id: `${id}-${i}`, type: 'text', maxlength: '6', placeholder: '______', spellcheck: 'false', autocapitalize: 'characters', ...NO_AUTOFILL,
    'aria-label': t('Zertifikat, Gruppe {n} von {count}', { n: i + 1, count: CERTIFICATE_GROUPS }), 'data-part': String(i),
  }));
  const parts = el('div', 'certificate-parts', { role: 'group', 'aria-label': t('Gerätezertifikat') },
    ...inputs.flatMap((inp, i) => (i ? [el('span', 'certificate-sep', { text: '-', 'aria-hidden': 'true' }), inp] : [inp])));
  const error = el('div', 'form-error certificate-error', { role: 'alert' });
  const note = el('div', 'form-note certificate-note');
  frame.body.append(subs, intro, cameraBox, cameraNote, parts, note, error);
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('OK') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: adding ? t('Später') : t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const text = () => inputs.map((x) => x.value).join('');
  let qrInvalid = false;
  let lastQrKey = null;
  function renderHead() {
    deviceEl.textContent = props.device;
    deviceEl.hidden = !props.device;
    serialEl.textContent = props.serial ? t('Seriennummer {serial}', { serial: serialText(props.serial) }) : t('Seriennummer unbekannt');
    showNote(props.existing ? t('Für dieses Gerät ist bereits ein Gerätezertifikat hinterlegt – „OK“ ersetzt es.') : '');
  }
  function showNote(text) { note.textContent = text; note.hidden = !text; }
  function check() {
    const all = text();
    let msg = '';
    let value = null;
    let knownSerial = false;
    if (qrInvalid) msg = t('Das Gerätezertifikat ist ungültig.');
    else if (all.length === 36) {
      const c = parseCertificate(all);
      if (!c.ok) msg = t('Das Gerätezertifikat ist ungültig (Prüfsumme falsch).');
      else if (props.serial && c.serial !== props.serial) msg = t('Das Gerätezertifikat gehört zur Seriennummer {serial}, das Gerät hat {device}.', { serial: serialText(c.serial), device: serialText(props.serial) });
      else {
        value = certificateText(c.serial, c.fdsk);
        const other = props.assignedTo?.(c.serial) ?? null;
        if (other) msg = t('Dieses Gerätezertifikat ist bereits {device} zugeordnet.', { device: other });
        takeOver = !!other;
        knownSerial = !!props.known?.(c.serial);
      }
    }
    if (!props.existing) showNote(knownSerial ? t('Für diese Seriennummer ist bereits ein Gerätezertifikat hinterlegt – „OK“ ersetzt es.') : '');
    if (!value) takeOver = false;
    error.textContent = msg;
    for (const x of inputs) x.toggleAttribute('aria-invalid', !!msg && !takeOver);
    ok.textContent = takeOver ? t('Übernehmen') : t('OK');
    ok.disabled = !value;
    return value;
  }
  function fill(raw, invalid = false) {
    qrInvalid = invalid;
    const groups = certificateGroups(raw);
    inputs.forEach((x, i) => { x.value = groups[i]; });
    const next = inputs.find((x) => x.value.length < 6) ?? inputs.at(-1);
    next.focus();
    check();
  }
  const done = (v) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    stopCamera?.();
    stopCamera = null;
    frame.close();
    props.onClose?.(v);
    resolve(v);
  };
  const submit = () => { const v = check(); if (v) done(v); };

  inputs.forEach((inp, i) => {
    inp.addEventListener('input', () => {
      qrInvalid = false;
      const clean = certificateGroups(inp.value)[0];
      if (inp.value !== clean) inp.value = clean;
      if (clean.length === 6 && i < inputs.length - 1 && document.activeElement === inp) inputs[i + 1].focus();
      check();
    });
    inp.addEventListener('paste', (e) => {
      const raw = e.clipboardData?.getData('text') ?? '';
      if (certificateGroups(raw).join('').length <= 6) return;
      e.preventDefault();
      fill(raw);
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Backspace' && !inp.value && i > 0) { e.preventDefault(); inputs[i - 1].focus(); }
    });
  });

  async function startCamera() {
    if (!camera?.supported?.()) {
      cameraBox.hidden = true;
      cameraNote.textContent = t('QR-Code-Erkennung ist hier nicht verfügbar – bitte das Zertifikat eingeben.');
      return;
    }
    try {
      const stop = await camera.start(video);
      if (closed) { stop(); return; }
      stopCamera = stop;
    } catch {
      if (closed) return;
      cameraBox.hidden = true;
      cameraNote.textContent = t('Keine Kamera verfügbar – bitte das Zertifikat eingeben.');
      return;
    }
    const scan = async () => {
      if (closed) return;
      const began = Date.now();
      try {
        for (const raw of await camera.detect(video)) {
          const key = certificateFromQrText(raw);
          if (!key) continue;
          const pure = certificateGroups(key).join('').length === key.length;
          const same = pure ? key.toUpperCase() === text() && !qrInvalid : qrInvalid && key === lastQrKey;
          lastQrKey = key;
          if (!same) fill(key, !pure);
          break;
        }
      } catch { }
      if (!closed) timer = setTimeout(scan, Math.max(0, SCAN_MS - (Date.now() - began)));
    };
    timer = setTimeout(scan, SCAN_MS);
  }

  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  renderHead();
  check();
  frame.open(host);
  inputs[0].focus();
  startCamera();

  return {
    result,
    element: dlg,
    takesOver: () => takeOver,
    update(next = {}) {
      if (closed) return;
      props = { ...props, ...next };
      renderHead();
      check();
    },
    destroy() { done(null); },
  };
}
