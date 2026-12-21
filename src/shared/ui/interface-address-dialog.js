import { t } from './i18n.js';
import { askForm } from './form-dialog.js';
import { ask } from './dialog.js';
import { parseAddress } from '../core/line-scan.js';
import { iaText } from '../core/knxip.js';

const UNKNOWN = '15.15.255';
const normal = (text) => { const n = parseAddress(text); return n === null ? null : iaText(n); };
const invalidText = (text) => (normal(text) === null ? t('Ungültige Adresse, erlaubt ist z. B. 1.1.250.') : (parseAddress(text) & 255) === 0 ? t('Diese Adresse ist für Koppler vorgesehen.') : '');

function writableReason(code) {
  switch (code) {
    case 'inUse': return t('Die Schnittstelle wird gerade für einen anderen Vorgang benutzt. Zum Ändern bitte zuerst diesen beenden.');
    case 'usbGone': return t('Die KNX-USB-Schnittstelle ist nicht angesteckt. Gezeigt werden die Angaben der letzten Sitzung.');
    case 'secureNoAccess': return t('Diese Schnittstelle ist gesichert und es ist kein Zugang zur Verwaltung bekannt. Gezeigt werden die Angaben der Suche.');
    case 'secureLogin': return t('Das Passwort der gesicherten Schnittstelle stimmt nicht. Gezeigt werden die Angaben der Suche.');
    case 'secureNoManagement': return t('Für diese gesicherte Schnittstelle ist nur der Tunnel-Zugang bekannt; zum Ändern wird der Zugang des Benutzers „Verwaltung“ gebraucht. Gezeigt werden die Angaben der Suche.');
    case 'secureServer': return t('Die gesicherte Schnittstelle weist sich nicht mit dem hinterlegten Authentifizierungscode aus. Gezeigt werden die Angaben der Suche.');
    default: return t('Diese Schnittstelle lässt sich nicht ändern.');
  }
}

function projectReasonText(code) {
  switch (code) {
    case 'noProject': return t('Wähle zuerst das Projekt aus, zu dem die Schnittstelle gehört.');
    case 'notFound': return t('Im ausgewählten Projekt gibt es kein Gerät mit der Seriennummer dieser Schnittstelle.');
    case 'noSerial': return t('Die Seriennummer der Schnittstelle ist nicht bekannt, sie lässt sich keinem Gerät im Projekt zuordnen.');
    case 'ambiguous': return t('Im ausgewählten Projekt gibt es mehrere Geräte mit der Seriennummer dieser Schnittstelle.');
    case 'notEditable': return t('Das ausgewählte Projekt lässt sich nicht ändern.');
    default: return t('Das Gerät der Schnittstelle im ausgewählten Projekt lässt sich nicht lesen.');
  }
}

const errText = (e) => (e instanceof TypeError || !e?.message ? t('Server nicht erreichbar.') : e.message);

async function withWait(promise) {
  const timer = setTimeout(() => document.documentElement.classList.add('is-waiting'), 300);
  try { return await promise; } finally { clearTimeout(timer); document.documentElement.classList.remove('is-waiting'); }
}

export async function changeInterfaceAddress({ api, key, name = '', app = 'editor', project = null, projectOwner = null, report = () => {} } = {}) {
  let notice = '';
  for (;;) {
    let st;
    try { st = await withWait(api.read(key, app === 'editor' ? project : null)); } catch (e) { report(errText(e)); return { changed: false }; }
    const out = await edit({ api, key, name, app, project, projectOwner, report, st, notice });
    if (!out.again) return { changed: out.changed };
    notice = out.again;
  }
}

async function edit({ api, key, name, app, project, projectOwner, report, st, notice }) {
  const editor = app === 'editor';
  const kind = st.kind ?? (key.startsWith('usb:') ? 'usb' : key.startsWith('routing:') ? 'routing' : 'tunnel');
  const shown = st.name || name || '';
  const writable = st.writable !== false;
  const slots = Array.isArray(st.slots) ? st.slots : [];
  const withSlots = kind === 'tunnel' && slots.length > 0;
  const ownLabel = `${shown || t('Schnittstelle')} – ${t('Physikalische Adresse')}`;
  const fields = [];
  if (kind === 'routing') {
    fields.push({ key: 'own', label: editor ? t('Routing – Absenderadresse des Editors') : t('Routing – Absenderadresse des Gerätemanagers'), value: st.own ?? '', placeholder: t('Automatisch (ab 0.0.1)') });
  } else if (withSlots) {
    for (const s of slots) fields.push({ key: `s${s.index}`, label: t('Tunnel {n}', { n: s.index }), value: s.address ?? '', slot: s });
  } else {
    fields.push({ key: 'own', label: ownLabel, value: st.own ?? UNKNOWN, required: true });
  }
  const start = Object.fromEntries(fields.map((f) => [f.key, f.value]));
  for (const f of fields) if (!writable) f.readOnly = true;
  let projectBox = false;
  if (editor && kind !== 'routing') {
    const dev = st.projectDevice ?? null;
    const reason = dev ? '' : projectReasonText(st.projectReason ?? (project ? 'unreadable' : 'noProject'));
    projectBox = true;
    fields.push({ key: 'project', type: 'checkbox', label: dev ? t('Auch im Projekt ändern: {name}', { name: dev.name }) : t('Auch im Projekt ändern'), value: false, disabled: !dev || !writable, ...(reason && { title: reason }) });
  }
  const parts = [];
  if (withSlots) parts.push(st.own ? t('{name}, eigene Adresse {address}', { name: shown, address: st.own }) : shown);
  if (writable) {
    if (kind === 'routing') parts.push(editor ? t('Die Adresse gilt nur im Editor, in ein Gerät wird nichts geschrieben.') : t('Die Adresse gilt nur im Gerätemanager, in ein Gerät wird nichts geschrieben.'));
    else if (editor && st.projectDevice) parts.push(t('Die Änderung wird dauerhaft in die Schnittstelle geschrieben. Ohne „Auch im Projekt ändern“ bleibt im Projekt die alte Adresse stehen, und das nächste Programmieren der Schnittstelle überschreibt die neue wieder.'));
    else parts.push(t('Die Änderung wird dauerhaft in die Schnittstelle geschrieben. Gehört die Schnittstelle zu einem Projekt, weicht sie danach davon ab: Das Projekt übernimmt die neue Adresse nicht, und das nächste Programmieren der Schnittstelle überschreibt sie wieder.'));
    if (st.dataSecureHint) parts.push(t('Gesicherte Geräte können Telegramme über die geänderte Adresse ablehnen, bis sie neu programmiert sind.'));
  }
  const addressFields = fields.filter((f) => f.key !== 'project');

  const validate = (v) => {
    if (!writable) return writableReason(st.reason);
    const rows = addressFields.map((f) => { const text = String(v[f.key] ?? '').trim(); return { f, text, n: normal(text), changed: text !== String(start[f.key] ?? '').trim() }; });
    for (const { f, text, changed } of rows) {
      if (!changed) continue;
      if (!text) { if (f.slot?.address) return t('Eine belegte Adresse kann nicht geleert werden.'); continue; }
      const bad = invalidText(text);
      if (bad) return bad;
    }
    const all = [...(withSlots && st.own ? [normal(st.own)] : []), ...rows.map((r) => r.n).filter(Boolean)];
    if (rows.some((r) => r.changed && r.n && all.filter((n) => n === r.n).length > 1)) return t('Jede Adresse darf nur einmal vorkommen.');
    return '';
  };
  const note = (v) => {
    if (!editor || !writable || !projectOwner) return '';
    for (const f of addressFields) {
      const text = String(v[f.key] ?? '').trim();
      if (!text || normal(text) === normal(start[f.key])) continue;
      const owner = projectOwner(text, st.projectDevice?.id ?? null);
      if (owner) return { text: t('{address} ist im Projekt schon vergeben: {name}', { address: normal(text), name: owner }), warn: true };
    }
    return '';
  };
  const body = (v) => {
    const put = { key, old: { own: st.own ?? null, slots: slots.map((s) => ({ index: s.index, address: s.address ?? null })) } };
    let any = false;
    for (const f of addressFields) {
      const now = String(v[f.key] ?? '').trim();
      const was = String(start[f.key] ?? '').trim();
      if (now === was || (now && was && normal(now) === normal(was))) continue;
      any = true;
      if (f.slot) (put.slots ??= []).push({ index: f.slot.index, address: normal(now) });
      else put.own = now === '' ? '' : normal(now);
    }
    if (!any) return null;
    if (projectBox && v.project === true) { put.toProject = true; put.project = project; }
    return put;
  };

  const out = { changed: false, again: '', projectFailed: '' };
  const submit = async (v) => {
    const put = body(v);
    if (!put) return '';
    for (;;) {
      try {
        const res = await api.write(put);
        out.changed = true;
        if (res?.project?.requested && res.project.ok === false) out.projectFailed = res.project.text || res.project.code || '';
        return '';
      } catch (e) {
        const d = e?.data ?? {};
        if (d.code === 'addressInUse' && !put.force) {
          const where = d.address ?? (Array.isArray(d.addresses) ? d.addresses.join(', ') : '');
          const go = await ask(where ? t('Die Adresse {address} benutzt schon ein anderes Gerät am Bus.', { address: where }) : errText(e), {
            kind: 'warning', title: t('Adresse schon vergeben'),
            buttons: [{ label: t('Trotzdem ändern'), value: true }, { label: t('Abbrechen'), value: false, primary: true }],
          });
          if (go !== true) return false;
          put.force = true;
          continue;
        }
        if (d.code === 'changed') { out.again = t('Die Adressen der Schnittstelle haben sich seit dem Lesen geändert und wurden neu gelesen. Bitte prüfen und erneut ändern.'); return ''; }
        if (d.state || d.code === 'verify' || (Array.isArray(d.changed) && d.changed.length)) { out.again = errText(e); return ''; }
        return errText(e);
      }
    }
  };

  const result = await askForm({
    title: t('Physikalische Adresse ändern'), icon: 'cog-outline', okLabel: t('Ändern'), text: parts.join('\n\n'), fields,
    validate, note, error: notice, onSubmit: submit,
  });
  if (result && out.projectFailed) report(t('Die Schnittstelle wurde geändert, die Adresse im Projekt aber nicht: {text}', { text: out.projectFailed }));
  return out;
}
