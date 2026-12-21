import { deviceLabel, deviceAddressText, compareDevicesByAddress } from '../core/device-label.js';
import { treeDeviceLabel } from '../platform/description-in-name.js';
import { ApiError } from '../platform/api-client.js';
import { ask, messageBlocks, YES_NO_SAFE } from './dialog.js';
import { askForm } from './form-dialog.js';
import { mediumRefusal } from './link-dialog.js';
import { askTopologyAdd } from './topology-add-dialog.js';
import { lineOf, segmentsOf, lineDefaultName, ownLineName, findLine, findArea, findSegment, devicesInArea, deviceLine, deviceSegment, segmentLabel, ownSegmentName, segmentDefaultName } from '../core/topology.js';
import { allowedChildMedia, defaultChildMedium, parentOfLine } from '../core/topology-media.js';
import { lineMover, moveSel } from '../core/topology-move.js';
import { t, tn } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { OK, lineKind, rootOf, topoLabel, addressTakenText } from './project-kit.js';
import { isMulticastAddress } from '../core/backbone-security.js';
import { projectOp, beginOp, stepLabel as L, stepSel, created } from './project-step.js';

const UNDO_FIELD_LABELS = {
  name: N_('Gerätename geändert'), description: N_('Geräteeinstellungen geändert'), status: N_('Geräteeinstellungen geändert'),
  comment: N_('Kommentar geändert'), installationHints: N_('Installationshinweise geändert'), serialNumber: N_('Seriennummer geändert'),
};
const UNDO_ADDRESS = N_('Adresse geändert: {from} → {to}');
const UNDO_PARKED = N_('Gerät geparkt');
const UNDO_UNPARKED = N_('Parken aufgehoben: {to}');
const UNDO_SPACE = N_('Ort geändert: {to}');
const UNDO_SPACE_NONE = N_('Ort entfernt');
const UNDO_IP = N_('IP-Einstellungen geändert');
const UNDO_PASSWORDS = N_('Passwörter geändert');
const UNDO_DEVICE_SETTINGS = N_('Geräteeinstellungen geändert');
const UNDO_SECURE_COMMISSIONING = N_('Sichere Inbetriebnahme geändert');
const UNDO_DUPLICATED = N_('Gerät „{name}“ dupliziert');
const UNDO_AREA_ADDED = N_('Bereich angelegt');
const UNDO_LINE_ADDED = N_('Linie in Bereich {area} angelegt');
const UNDO_AREAS_ADDED = N_('{n} Bereiche angelegt');
const UNDO_LINES_ADDED = N_('{n} Linien in Bereich {area} angelegt');
const UNDO_SEGMENTS_ADDED = N_('{n} Segmente in Linie {line} angelegt');
const UNDO_AREA_DELETED = N_('Bereich „{name}“ gelöscht');
const UNDO_LINE_DELETED = N_('Linie „{name}“ gelöscht');
const UNDO_AREA_CHANGED = N_('Bereich „{name}“ geändert');
const UNDO_LINE_CHANGED = N_('Linie „{name}“ geändert');
const UNDO_LINE_ADDRESS = N_('Adresse von „{name}“ geändert');
const UNDO_BACKBONE_MULTICAST = N_('Multicast-Adresse geändert');
const UNDO_BACKBONE_LATENCY = N_('Netzwerklatenz des Backbones geändert');
const UNDO_BACKBONE_SECURITY = N_('Sicherheit des IP-Backbones geändert');
const UNDO_BACKBONE_CONNECTION = N_('Verbindung des Backbones geändert');
const UNDO_MOVED_MANY = N_('{n} Geräte nach „{line}“ verschoben');
const UNDO_PARKED_MANY = N_('{n} Geräte geparkt');
const UNDO_SEGMENT_ADDED = N_('Segment in Linie {line} angelegt');
const UNDO_SEGMENT_DELETED = N_('Segment „{name}“ gelöscht');
const UNDO_SEGMENT_CHANGED = N_('Segment „{name}“ geändert');
const UNDO_FIELDS = new Set(Object.keys(UNDO_FIELD_LABELS));
const UNDO_PLACE = new Set(['address', 'line', 'space', 'ipConfig']);

export function createProjectTopologyEdit(sh) {
  const pwCache = { key: '', values: null };
  const pwKey = (d, dv) => `${d.id}/${dv?.id}/${dv?.modified ?? ''}`;
  const { ctx, api, fieldRefusal, setStatus, tabKey } = sh;
  const { B } = sh;
  const { refresh } = sh;
  const { dropGoneSteps, moveLineMarks, moveLineSteps, nav, retarget, savePanes, setLower } = sh;
  const { renderWindow } = sh;
  const { syncLayout } = sh;
  const { undoLabel, undoWrap } = sh;
  const whenRouted = (...a) => sh.whenRouted(...a);
  const showDevice = (...a) => sh.showDevice(...a);
  const askCertificates = (...a) => sh.askCertificates(...a);

  async function duplicateDevice(x, devId) {
    const d = rootOf(x);
    const dv = d.project.devices.find((v) => v.id === devId);
    if (!dv) return;
    for (const tb of ctx.tabs.filter((y) => y.prj === d.id && y.dev === devId && y.state.model)) {
      await ctx.commitPending?.(tb.state);
      const wasBlocked = tb.state.saveBlocked;
      if (wasBlocked || !(await ctx.saveState(tb.state))) {
        setStatus(t('Nicht dupliziert: Die letzten Änderungen dieses Geräts konnten nicht gespeichert werden. Bitte später erneut versuchen bzw. neu laden.'), wasBlocked ? true : 'note');
        return;
      }
    }
    let copy = null;
    try {
      copy = await projectOp(api, { label: L(UNDO_DUPLICATED, { name: deviceLabel(dv) }), jump: created('dev', { view: 'topology', parent: { kind: 'dev', dev: devId } }) }, () => api.projects.devices.duplicate(d.id, devId));
      try { await refresh(d); } catch { }
      for (const p of [d, d.lower]) { p?.expanded?.add('none'); if (dv.space) p?.expanded?.add(`space:${dv.space}`); }
      setStatus(t('Gerät „{name}“ dupliziert – die Kopie hat keine physikalische Adresse und keine Gruppenadressen.', { name: deviceLabel(dv) }));
      if (copy?.id) showDevice(x, copy.id);
    } catch (e) { setStatus(e.message, e); await mediumRefusal(e); }
    savePanes(d);
    renderWindow(d);
    ctx.renderProps();
    if (copy?.id) await askCertificates(d, [copy]);
  }

  function placeLabel(d, old, dv, key) {
    if (key === 'ipConfig') return undoLabel(UNDO_IP);
    if (key === 'space') return dv?.space ? undoLabel(UNDO_SPACE, { to: B.spaceNameOf(d, dv.space) }) : undoLabel(UNDO_SPACE_NONE);
    if (old?.address && dv && !dv.address) return undoLabel(UNDO_PARKED);
    if (dv?.address && old && !old.address) return undoLabel(UNDO_UNPARKED, { to: deviceAddressText(dv) });
    return undoLabel(UNDO_ADDRESS, { from: old ? deviceAddressText(old) : '', to: dv ? deviceAddressText(dv) : '' });
  }

  function plannedPlaceLabel(d, old, key, body) {
    if (key === 'ipConfig') return undoLabel(UNDO_IP);
    if (key === 'space') return body.space ? undoLabel(UNDO_SPACE, { to: B.spaceNameOf(d, body.space) }) : undoLabel(UNDO_SPACE_NONE);
    const parked = key === 'address' ? !body.address : key === 'line' && !body.line;
    if (parked && old?.address) return undoLabel(UNDO_PARKED);
    const from = old ? deviceAddressText(old) : '';
    const to = key === 'address' ? body.address ?? '' : body.line ? topoLabel(d.project.topology, body.line) : from;
    if (to && old && !old.address) return undoLabel(UNDO_UNPARKED, { to });
    return undoLabel(UNDO_ADDRESS, { from, to });
  }

  async function patchDevice(d, devId, key, value, extra = {}) {
    const park = key === 'address' && /^\d+\.\d+\.$/.test(value ?? '') ? value.slice(0, -1) : null;
    const body = { ...(park ? { line: park, address: null } : key === 'line' ? { line: value } : key === 'address' ? { address: value || null } : { [key]: value }), ...extra };
    let saved = false;
    let oldLine = null;
    const save = async () => {
      try {
        const { backboneKeyed, notice, ...dv } = await api.projects.devices.update(d.id, devId, body);
        saved = true;
        if (backboneKeyed !== undefined) d.project.backboneKeyed = backboneKeyed;
        const oldKey = pwKey(d, d.project.devices.find((x) => x.id === devId));
        d.project.devices = d.project.devices.map((x) => (x.id === devId ? dv : x));
        if (pwCache.key === oldKey) {
          if (key === 'secureCommissioning' || extra.secureCommissioning !== undefined) pwCache.key = '';
          else if (key === 'ipSecurity' && pwCache.values) {
            for (const [k, v] of Object.entries(value)) { if (v) pwCache.values[k] = v; else delete pwCache.values[k]; }
            pwCache.key = pwKey(d, dv);
          }
        }
        const tb = ctx.tabs.find((x) => x.key === tabKey(d.id, devId));
        if (tb) { tb.state.label = deviceLabel(dv); tb.state.tabLabel = treeDeviceLabel(dv); tb.state.device = dv; }
        if (ctx.view === 'device' && ctx.S === tb?.state) document.title = `${ctx.config.name} – ${deviceLabel(dv)}`;
        setStatus(notice ? addressTakenText([notice]) : t('Gespeichert.'));
      } catch (e) { setStatus(e.message, e); }
    };
    if (key === 'ipSecurity') await undoWrap(d, devId, { label: undoLabel(UNDO_PASSWORDS), parts: ['passwords'], jump: { kind: 'device', tab: 'ip' } }, save);
    else if (UNDO_FIELDS.has(key)) await undoWrap(d, devId, { label: undoLabel(UNDO_FIELD_LABELS[key]), parts: extra.secureCommissioning !== undefined ? ['fields', 'passwords'] : ['fields'], jump: { kind: 'device', focus: { kind: 'prop', key } } }, save);
    else if (UNDO_PLACE.has(key)) {
      const old = d.project.devices.find((x) => x.id === devId);
      oldLine = old ? deviceLine(old) : null;
      const label = () => (saved ? placeLabel(d, old, d.project.devices.find((x) => x.id === devId), key) : plannedPlaceLabel(d, old, key, body));
      await undoWrap(d, devId, { label, parts: key === 'ipConfig' ? ['place'] : ['place', 'tunnels'], jump: { kind: 'device', tab: key === 'ipConfig' ? 'ip' : 'settings', focus: { kind: 'prop', key: key === 'ipConfig' ? 'assign' : key === 'space' ? 'space' : 'address' } } }, save);
    } else {
      const dv = d.project.devices.find((x) => x.id === devId);
      await projectOp(api, { label: L(key === 'secureCommissioning' ? UNDO_SECURE_COMMISSIONING : UNDO_DEVICE_SETTINGS), object: { kind: 'device', id: devId, text: dv ? deviceLabel(dv) : '' }, jump: { view: 'device', dev: devId, kind: 'device', focus: { kind: 'prop', key } } }, save);
    }
    const now = (key === 'address' || key === 'line') ? d.project.devices.find((x) => x.id === devId) : null;
    if (saved && now && deviceLine(now) !== oldLine) showDevice(d.lowerOpen && d.focus === 'lower' ? d.lower : d, devId);
    renderWindow(d);
    ctx.renderProps();
  }

  function openCatalog(x) {
    const d = rootOf(x);
    if (d.panel === 'products' || (d.lowerOpen && d.lower.panel === 'products')) { renderWindow(d); syncLayout(); return; }
    if (x.isLower && x.panel === 'catalog') { sh.setPanel(x, 'products'); savePanes(d); renderWindow(d); syncLayout(); ctx.renderProps(); return; }
    setLower(d, 'products');
  }

  async function askNewChildren(kind, title, under, parent, opts = {}) {
    const medias = allowedChildMedia(parent, kind);
    if (!medias.length) return null;
    return askTopologyAdd({ kind, title, under, medias, defaultMedium: defaultChildMedium(parent, kind), ...opts });
  }
  async function createEach(rows, single, multi, create) {
    const made = [];
    let error = null;
    try {
      if (rows.length === 1) made.push(await projectOp(api, single, () => create(rows[0])));
      else {
        const op = beginOp(api, multi);
        const run = async () => { for (const r of rows) made.push(await create(r)); };
        await (op ? op.run(run) : run());
      }
    } catch (e) { error = e; setStatus(made.length ? t('{n} von {total} angelegt, dann abgebrochen: {error}', { n: made.length, total: rows.length, error: e.message }) : e.message, e); }
    return { made, error };
  }
  const childBody = (r) => ({ ...(r.number !== undefined && { address: r.number }), ...(r.name && { name: r.name }), medium: r.medium });

  async function addArea(d) {
    const topo = d.project.topology;
    const v = await askNewChildren('area', t('Bereiche hinzufügen'), t('unter Backbone'), parentOfLine(topo, '0.0'),
      { min: 1, max: 15, taken: new Set(topo.areas.map((x) => x.address)), suffix: '.0', label: (n) => t('Bereich {n}', { n }) });
    if (!v) return;
    const { made, error } = await createEach(v.rows,
      { label: L(UNDO_AREA_ADDED), jump: created('line', { view: 'topology', parent: stepSel.line('0.0') }) },
      { label: L(UNDO_AREAS_ADDED, { n: v.rows.length }), jump: { view: 'topology', parent: stepSel.line('0.0') } },
      (r) => api.projects.topology.addArea(d.id, childBody(r)));
    if (!made.length) return;
    try {
      await refresh(d);
      const a = made.at(-1);
      if (!error) setStatus(made.length > 1 ? t('{n} Bereiche angelegt.', { n: made.length }) : t('Bereich „{name}“ angelegt.', { name: topoLabel(d.project.topology, `${a.address}.0`) }));
      nav(d, { kind: 'line', line: `${a.address}.0` });
      renderWindow(d);
    } catch (e) { setStatus(e.message, e); }
  }

  async function addLine(d, b) {
    const topo = d.project.topology;
    const v = await askNewChildren('line', t('Linien hinzufügen'), t('unter {address}', { address: `${b}.0` }), parentOfLine(topo, `${b}.0`),
      { min: 1, max: 15, taken: new Set((findArea(topo, b)?.lines ?? []).map((x) => x.address)), prefix: `${b}.`, label: (n) => t('Linie {line}', { line: `${b}.${n}` }) });
    if (!v) return;
    const { made, error } = await createEach(v.rows,
      { label: L(UNDO_LINE_ADDED, { area: b }), jump: created('line', { view: 'topology', parent: stepSel.line(`${b}.0`) }) },
      { label: L(UNDO_LINES_ADDED, { n: v.rows.length, area: b }), jump: { view: 'topology', parent: stepSel.line(`${b}.0`) } },
      (r) => api.projects.topology.addLine(d.id, b, childBody(r)));
    if (!made.length) return;
    try {
      await refresh(d);
      d.expanded.add(`line:${b}.0`);
      const l = made.at(-1);
      if (!error) setStatus(made.length > 1 ? t('{n} Linien angelegt.', { n: made.length }) : t('Linie „{name}“ angelegt.', { name: topoLabel(d.project.topology, l.line) }));
      nav(d, { kind: 'line', line: l.line });
      renderWindow(d);
    } catch (e) { setStatus(e.message, e); }
  }

  const segLabel = (d, line, no) => segmentLabel(line, findSegment(findLine(d.project.topology, line), no) ?? { number: no }, t);
  const segJump = (line, no) => ({ view: 'topology', select: stepSel.segment(line, no), parent: stepSel.line(line) });

  async function addSegment(d, line) {
    const ln = findLine(d.project.topology, line);
    const taken = new Set([...segmentsOf(ln).map((x) => x.number), ...(Number.isInteger(ln?.mainNumber) ? [ln.mainNumber] : [])]);
    const v = await askNewChildren('segment', t('Segmente hinzufügen'), t('unter {address}', { address: line }), parentOfLine(d.project.topology, line), { min: 1, max: 127, taken });
    if (!v) return;
    const { made, error } = await createEach(v.rows,
      { label: L(UNDO_SEGMENT_ADDED, { line }), jump: { view: 'topology', parent: stepSel.line(line) } },
      { label: L(UNDO_SEGMENTS_ADDED, { n: v.rows.length, line }), jump: { view: 'topology', parent: stepSel.line(line) } },
      (r) => api.projects.topology.addSegment(d.id, line, childBody(r)));
    if (!made.length) return;
    try {
      await refresh(d);
      d.expanded.add(`line:${line}`);
      const sg = made.at(-1);
      if (!error) setStatus(made.length > 1 ? t('{n} Segmente angelegt.', { n: made.length }) : t('Segment „{name}“ angelegt.', { name: segLabel(d, line, sg.number) }));
      nav(d, { kind: 'segment', line, segment: sg.number });
      renderWindow(d);
    } catch (e) { setStatus(e.message, e); }
  }

  async function patchSegment(d, line, no, body) {
    try {
      const nm = segLabel(d, line, no);
      await projectOp(api, { label: L(UNDO_SEGMENT_CHANGED, { name: nm }), object: { kind: 'line', id: line, text: nm }, jump: { ...segJump(line, no), focus: { kind: 'prop', key: Object.keys(body)[0] } } },
        () => api.projects.topology.updateSegment(d.id, line, no, body));
      await refresh(d);
      setStatus(t('Gespeichert.'));
    } catch (e) { setStatus(e.message, fieldRefusal(e, false)); }
    renderWindow(d);
    ctx.renderProps();
  }
  const commitSegment = async (d, line, no, key, value) => {
    line = liveLine(d, line);
    if (key === 'domainAddress' && !(await confirmDoaChange(d, line, no))) { ctx.renderProps(); return null; }
    return patchSegment(d, line, no, { [key]: key === 'name' ? ownSegmentName(value, no, t) : value });
  };

  async function confirmDoaChange(d, line, no = null) {
    const area = no === null && /.0$/.test(line) ? findArea(d.project.topology, +line.split('.')[0]) : null;
    const lines = new Set([line, ...(area && area.medium === 'RF' ? (area.lines ?? []).filter((l) => l.medium === 'RF').map((l) => `${area.address}.${l.address}`) : [])]);
    const hit = d.project.devices.filter((x) => lines.has(deviceLine(x)) && deviceSegment(x) === no && x.loaded?.config).sort(compareDevicesByAddress);
    if (!hit.length) return true;
    const label = no === null ? topoLabel(d.project.topology, line) : segLabel(d, line, no);
    return ask('', {
      title: t('Domänenadresse ändern'), icon: 'alert-outline', kind: 'warning',
      content: messageBlocks([{ head: t('Nach dem Ändern der Domänenadresse von {label} werden die bereits konfigurierten Geräte nicht mehr erreichbar sein:', { label }), items: hit.map(deviceLabel), max: 30 }]),
      buttons: [{ label: t('OK'), value: true }, { label: t('Abbrechen'), value: false, primary: true }],
    });
  }

  async function renameSegment(d, line, no) {
    const x = findSegment(findLine(d.project.topology, line), no);
    if (!x) return;
    const v = await askForm({ title: t('Segment umbenennen'), okLabel: t('Speichern'),
      fields: [{ key: 'name', label: t('Name'), value: ownSegmentName(x.name, no, t), placeholder: segmentDefaultName(no, x.medium, t), editDefault: true }, { key: 'description', label: t('Beschreibung'), value: x.description ?? '', multiline: true }] });
    if (!v) return;
    const body = {};
    if (ownSegmentName(v.name, no, t) !== ownSegmentName(x.name, no, t)) body.name = ownSegmentName(v.name, no, t);
    if ((v.description ?? '') !== (x.description ?? '')) body.description = v.description ?? '';
    if (Object.keys(body).length) await patchSegment(d, line, no, body);
  }

  async function removeSegment(d, line, no) {
    const label = segLabel(d, line, no);
    const count = d.project.devices.filter((x) => deviceLine(x) === line && deviceSegment(x) === no).length;
    const q = count ? tn(count, 'Segment „{name}“ mit 1 Gerät endgültig löschen? Das Gerät wird mitgelöscht.', 'Segment „{name}“ mit {n} Geräten endgültig löschen? Die Geräte werden mitgelöscht.', { name: label })
      : t('Segment „{name}“ endgültig löschen?', { name: label });
    if (!(await ask(q, { title: t('Segment aus der Linie löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    try {
      await projectOp(api, { label: L(UNDO_SEGMENT_DELETED, { name: label }), object: { kind: 'line', id: line, text: label }, jump: segJump(line, no) },
        () => api.projects.topology.removeSegment(d.id, line, no, count > 0 ? { devices: count } : {}));
      setStatus(t('Segment „{name}“ gelöscht.', { name: label }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) { setStatus(e.message); await ask(e.message, { title: t('Löschen nicht möglich'), icon: 'information-outline', buttons: OK() }); } else setStatus(e.message, e);
      return;
    }
    try { await refresh(d); syncDeviceTabs(d); } catch (e) { setStatus(e.message, e); }
    const r = rootOf(d);
    const hashed = retarget(r, (s) => s.kind === 'segment' && s.line === line && s.segment === no, () => ({ kind: 'line', line }));
    dropGoneSteps(r);
    if (!hashed) { renderWindow(d); ctx.renderProps(); } else drawLower(r);
  }

  async function removeLine(d, line) {
    const k = lineKind(line);
    if (k === 'backbone') return;
    const label = topoLabel(d.project.topology, line);
    const b = +line.split('.')[0];
    const count = k === 'area' ? devicesInArea(d.project.devices, b).length : d.project.devices.filter((x) => deviceLine(x) === line).length;
    if (!count) {
      const withLines = k === 'area' && findArea(d.project.topology, b)?.lines.length;
      const q = k === 'line' ? t('Linie „{name}“ endgültig löschen?', { name: label })
        : withLines ? t('Bereich „{name}“ mit seinen Linien endgültig löschen?', { name: label }) : t('Bereich „{name}“ endgültig löschen?', { name: label });
      if (!(await ask(q, { title: k === 'line' ? t('Linie löschen') : t('Bereich löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    }
    try {
      await projectOp(api, {
        label: L(k === 'area' ? UNDO_AREA_DELETED : UNDO_LINE_DELETED, { name: label }),
        object: { kind: k, id: k === 'area' ? String(b) : line, text: label },
        jump: { view: 'topology', select: stepSel.line(k === 'area' ? `${b}.0` : line), parent: stepSel.line(k === 'area' ? '0.0' : `${b}.0`) },
      }, () => (k === 'area' ? api.projects.topology.removeArea(d.id, b) : api.projects.topology.removeLine(d.id, line)));
      setStatus(k === 'area' ? t('Bereich „{name}“ gelöscht.', { name: label }) : t('Linie „{name}“ gelöscht.', { name: label }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) { setStatus(e.message); await ask(e.message, { title: t('Löschen nicht möglich'), icon: 'information-outline', buttons: OK() }); }
      else setStatus(e.message, e);
      return;
    }
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    const r = rootOf(d);
    const gone = (l) => l === line || (k === 'area' && !!l && l.split('.')[0] === String(b));
    for (const p of [r, r.lower]) if (gone(p.lineSel)) p.lineSel = null;
    const parent = k === 'area' ? '0.0' : `${b}.0`;
    const hashed = retarget(r, (s) => (s.kind === 'line' || s.kind === 'segment') && gone(s.line), () => ({ kind: 'line', line: parent }));
    dropGoneSteps(r);
    if (!hashed) { renderWindow(d); ctx.renderProps(); } else drawLower(r);
  }
  function drawLower(r) { if (r.lowerOpen) renderWindow(r, 'lower'); }

  const liveLine = (d, line) => rootOf(d).renamedLines?.get(line) ?? line;

  async function patchLine(d, line, body) {
    const r = rootOf(d);
    const moving = 'address' in body ? 1 : 0;
    r.linesMoving = (r.linesMoving ?? 0) + moving;
    try { await saveLine(d, line, body); } finally { r.linesMoving -= moving; }
  }
  async function saveLine(d, line, body) {
    line = liveLine(d, line);
    const k = lineKind(line);
    const b = +line.split('.')[0];
    let next = line;
    try {
      const nm = topoLabel(d.project.topology, line);
      const newLine = 'address' in body ? (k === 'line' ? String(body.address) : `${body.address}.0`) : null;
      const area = k !== 'line';
      await projectOp(api, {
        label: 'address' in body ? L(UNDO_LINE_ADDRESS, { name: nm }) : L(area ? UNDO_AREA_CHANGED : UNDO_LINE_CHANGED, { name: nm }),
        object: { kind: area ? 'area' : 'line', id: area ? String(b) : line, text: nm },
        jump: { view: 'topology', select: stepSel.line(line), ...(newLine && { alt: [stepSel.line(newLine)] }), parent: stepSel.line(area ? '0.0' : `${b}.0`), focus: { kind: 'prop', key: Object.keys(body)[0] } },
      }, async () => {
        if (k === 'line') next = (await api.projects.topology.updateLine(d.id, line, body)).line;
        else next = `${(await api.projects.topology.updateArea(d.id, b, body)).address}.0`;
      });
      await refresh(d);
      syncDeviceTabs(d);
      setStatus(t('Gespeichert.'));
    } catch (e) { setStatus(e.message, fieldRefusal(e, 'address' in body)); }
    if (next !== line) {
      const r = rootOf(d);
      const move = lineMover(line, next);
      moveLineMarks(r, move);
      for (const p of [r, r.lower]) {
        p.expanded.add(`line:${next}`);
        if (k === 'line') p.expanded.add(`line:${next.split('.')[0]}.0`);
      }
      const names = r.renamedLines ??= new Map();
      const old = [line, ...(k === 'area' ? (findArea(r.project.topology, +next.split('.')[0])?.lines ?? []).map((l) => `${b}.${l.address}`) : [])];
      for (const l of old) names.set(l, move(l));
      try {
        const hashed = retarget(r, (s) => moveSel(s, move) !== s, (s) => moveSel(s, move), { keep: true });
        moveLineSteps(r, move);
        if (hashed) { renderWindow(r); await whenRouted(location.hash); ctx.renderProps(); return; }
      } finally { for (const l of old) names.delete(l); }
    }
    renderWindow(d);
    ctx.renderProps();
  }

  async function commitLine(d, line, key, value) {
    line = liveLine(d, line);
    if (key === 'domainAddress' && !(await confirmDoaChange(d, line))) { ctx.renderProps(); return null; }
    if (key === 'name' || key === 'areaName') {
      if (key === 'name') value = ownLineName(value, line, t);
    }
    if (key !== 'address') return patchLine(d, line, { [key]: value });
    const m = /^(\d{1,2})\.(\d{1,2})$/.exec(value);
    if (!m) { setStatus(t('Ungültige Adresse (Bereich.Linie, z. B. 1.2).'), 'hint'); ctx.renderProps(); return null; }
    const hadFocus = !!document.activeElement?.closest?.('.ui-address');
    return patchLine(d, line, { address: lineKind(line) === 'line' ? `${+m[1]}.${+m[2]}` : +m[1] }).then(() => {
      if (hadFocus) setTimeout(() => document.querySelector('.project-setting[data-key="address"] .ui-address input')?.focus(), 0);
    });
  }

  async function commitBackbone(d, key, value) {
    if (key === 'ipMulticast' && !isMulticastAddress(String(value ?? '').trim())) {
      setStatus(t('Ungültige Multicast-Adresse – erlaubt sind IPv4-Multicast-Adressen von 224.0.0.0 bis 239.255.255.255.'), 'hint');
      ctx.renderProps();
      return;
    }
    try {
      await projectOp(api, {
        label: L(key === 'ipMulticast' ? UNDO_BACKBONE_MULTICAST : key === 'networkLatency' ? UNDO_BACKBONE_LATENCY : key === 'backboneBusAccess' ? UNDO_BACKBONE_CONNECTION : UNDO_BACKBONE_SECURITY),
        jump: { view: 'topology', select: stepSel.line('0.0'), focus: { kind: 'prop', key: key === 'backboneBusAccess' ? 'busAccess' : key } },
      }, () => api.projects.update(d.id, { [key]: key === 'ipMulticast' ? String(value).trim() : value }));
      await refresh(d);
      syncDeviceTabs(d);
      setStatus(t('Gespeichert.'));
    } catch (e) { setStatus(e.message, fieldRefusal(e, true)); }
    renderWindow(d);
    ctx.renderProps();
  }

  async function renameLine(d, line) {
    const x = findLine(d.project.topology, line);
    if (!x) return;
    const k = lineKind(line);
    const title = k === 'backbone' ? t('Backbone umbenennen') : k === 'area' ? t('Bereich umbenennen') : t('Linie umbenennen');
    const v = await askForm({ title, okLabel: t('Speichern'),
      fields: [{ key: 'name', label: t('Name'), value: ownLineName(x.name, line, t), placeholder: lineDefaultName(line, x.medium, t), editDefault: true }, { key: 'description', label: t('Beschreibung'), value: x.description ?? '', multiline: true }] });
    if (!v) return;
    const body = {};
    const name = ownLineName(v.name, line, t);
    if (name !== ownLineName(x.name, line, t)) body.name = name;
    if ((v.description ?? '') !== (x.description ?? '')) body.description = v.description ?? '';
    if (Object.keys(body).length) await patchLine(d, line, body);
  }

  async function renameDevice(d, devId) {
    const dv = d.project.devices.find((x) => x.id === devId);
    if (!dv) return;
    const std = dv.product?.text ?? '';
    const own = dv.name && dv.name !== std ? dv.name : '';
    const v = await askForm({ title: t('Gerät umbenennen'), okLabel: t('Speichern'), fields: [{ key: 'name', label: t('Name'), value: own, placeholder: std || undefined, editDefault: !!std, required: !std }] });
    if (!v) return;
    const nm = String(v.name ?? '').trim();
    const next = !nm || nm === std ? '' : nm;
    if (!next && !std) return;
    if (next !== own) await patchDevice(d, devId, 'name', next);
  }

  async function moveDevice(d, devIds, line, { parkIfFull = false, segment } = {}) {
    const inSeg = (dv) => segment === undefined || deviceSegment(dv) === segment;
    const devs = [devIds].flat().map((id) => d.project.devices.find((x) => x.id === id))
      .filter((dv) => dv && !(line ? (parkIfFull ? deviceLine(dv) : lineOf(dv.address)) === line && inSeg(dv) : !dv.address));
    if (!devs.length) return 0;
    let moved = 0;
    let firstMoved = null;
    let parked = 0;
    let failure = null;
    let last = null;
    const notices = [];
    const joint = devs.length > 1 ? beginOp(api, {
      label: line ? L(UNDO_MOVED_MANY, { n: devs.length, line: topoLabel(d.project.topology, line) }) : L(UNDO_PARKED_MANY, { n: devs.length }),
      object: { kind: 'device', id: devs[0].id, text: deviceLabel(devs[0]) },
      jump: { view: 'device', dev: devs[0].id, kind: 'device', tab: 'settings' },
    }) : null;
    try {
      const stayOf = (dv) => segment !== undefined && line && lineOf(dv.address) === line;
      const stayBody = (dv) => (stayOf(dv) ? { segment } : { line });
      for (const dv of devs) {
        const label = () => (last ? placeLabel(d, dv, last, 'line') : plannedPlaceLabel(d, dv, 'line', stayBody(dv)));
        last = null;
        await undoWrap(d, dv.id, { label, parts: ['place', 'tunnels'], jump: { kind: 'device', tab: 'settings' }, ...(joint && { joinOp: joint }) }, async () => {
          const stay = stayOf(dv);
          try { last = await api.projects.devices.update(d.id, dv.id, stay ? { segment } : segment ? { line, segment } : { line }); } catch (e) {
            if (!(parkIfFull && line && e instanceof ApiError && e.status === 409 && e.data?.code === 'lineFull')) throw e;
            last = await api.projects.devices.update(d.id, dv.id, { line, address: null });
          }
          if (last.notice) { notices.push(last.notice); const { notice, ...rest } = last; last = rest; }
          if (line && !last.address) parked++;
        });
        moved++;
        firstMoved ??= dv.id;
      }
    } catch (e) { failure = e; } finally {
      try { await refresh(d); syncDeviceTabs(d); } catch (e) { failure = failure ?? e; }
    }
    if (moved) { if (line) d.expanded.add(`line:${line}`); else d.expanded.add('none'); }
    if (moved && line && parkIfFull) for (const q of [d, d.lower]) for (const k of ['line:0.0', `line:${line.split('.')[0]}.0`, `line:${line}`]) q?.expanded?.add(k);
    if (firstMoved) showDevice(d, firstMoved);
    if (failure) {
      setStatus(moved ? t('{n} von {total} Geräten verschoben, dann abgebrochen: {error}', { n: moved, total: devs.length, error: failure.message }) : failure.message, failure);
    } else if (notices.length && notices.length === parked) {
      setStatus(addressTakenText(notices));
    } else if (parked) {
      const ln = topoLabel(d.project.topology, line);
      setStatus(devs.length === 1 ? t('Gerät „{name}“ nach „{line}“ verschoben – die Linie ist voll, das Gerät steht ohne Adresse geparkt.', { name: deviceLabel(last), line: ln })
        : t('{n} Geräte nach „{line}“ verschoben, davon {parked} ohne Adresse geparkt (Linie voll).', { n: devs.length, line: ln, parked }));
    } else if (segment !== undefined && line && devs.every((dv) => deviceLine(dv) === line)) {
      const where = segment === null ? topoLabel(d.project.topology, line) : segLabel(d, line, segment);
      setStatus(devs.length === 1 ? t('Gerät „{name}“ nach „{line}“ verschoben (Adresse unverändert).', { name: deviceLabel(last), line: where }) : t('{n} Geräte nach „{line}“ verschoben (Adressen unverändert).', { n: devs.length, line: where }));
    } else if (devs.length === 1) {
      setStatus(line ? t('Gerät „{name}“ nach „{line}“ verschoben (neue Adresse {address}).', { name: deviceLabel(last), line: topoLabel(d.project.topology, line), address: last.address })
        : t('Gerät „{name}“ ist geparkt: ohne Adresse, in seiner Linie.', { name: deviceLabel(last) }));
    } else {
      setStatus(line ? t('{n} Geräte nach „{line}“ verschoben.', { n: devs.length, line: topoLabel(d.project.topology, line) }) : t('{n} Geräte sind geparkt: ohne Adresse, in ihrer Linie.', { n: devs.length }));
    }
    renderWindow(d);
    ctx.renderProps();
    if (failure) await mediumRefusal(failure);
    return moved;
  }

  function syncDeviceTabs(d) {
    for (const tb of ctx.tabs) {
      if (tb.prj !== d.id) continue;
      const dv = d.project.devices.find((x) => x.id === tb.dev);
      if (dv) { tb.state.label = deviceLabel(dv); tb.state.tabLabel = treeDeviceLabel(dv); tb.state.device = dv; }
    }
  }

  return { drawLower, duplicateDevice, patchDevice, pwCache, pwKey, openCatalog, addArea, addLine, addSegment, commitSegment, renameSegment, removeSegment, removeLine, commitLine, commitBackbone, renameLine, renameDevice, moveDevice, syncDeviceTabs };
}
