import { serialFromBase64, serialToBase64 } from './device-security.js';
import { gaStyleOf } from './group-addresses.js';
import { N_ } from './i18n.js';
import { GUID_RE, writeComment, etsTime, sameTime } from './knxproj-write-helpers.js';
import { setOrdered, CODEPAGE_OF, STATUS } from './knxproj-write-maps.js';
import { PROJECT_NUMBER_MAX, COMPLETION_DEFAULT, PROJECT_TYPE_DEFAULT } from './project-info.js';
import { cleanTags, tagsOfAttrs } from './project-tags.js';
import { PROJECT_NAME_MAX } from './schema-caps.js';
import { resolveObjectPath } from './todo-path.js';
import { el } from './xml-write.js';
import { child } from './xml.js';

const NAME50 = PROJECT_NAME_MAX;

export function cleanupRefs(ctx, removedGaIds) {
  const { inst, rel, setAttr, deletedDevIds } = ctx;
  const relDeleted = new Set([...removedGaIds].flatMap((id) => [id, rel(id)]));
  if (deletedDevIds.size || relDeleted.size) {
    const slotsFreed = new Set();
    const rec = (p) => {
      p.children = p.children.filter((c) => {
        if (c.name === 'DeviceInstanceRef' && deletedDevIds.has(c.attrs.RefId)) return false;
        if ((c.name === 'Send' || c.name === 'Receive' || c.name === 'Connector') && relDeleted.has(c.attrs.GroupAddressRefId)) return false;
        if (c.name === 'GroupAddressRef' && relDeleted.has(c.attrs.RefId)) return false;
        if (c.name === 'Slot' && p.name === 'RfFastAckSlots' && relDeleted.has(c.attrs.GroupAddressRefId)) { slotsFreed.add(p); return false; }
        return true;
      });
      for (const k of ['Links', 'Acknowledges']) {
        if (p.attrs[k] === undefined || !relDeleted.size) continue;
        const list = p.attrs[k].split(/\s+/).filter(Boolean).filter((x) => !relDeleted.has(x));
        setAttr(p, k, list.join(' '));
      }
      if (p.attrs.DefaultGroupRange !== undefined && relDeleted.has(p.attrs.DefaultGroupRange)) setAttr(p, 'DefaultGroupRange', '');
      for (const c of p.children) rec(c);
      p.children = p.children.filter((c) => !(c.name === 'RfFastAckSlots' && slotsFreed.has(c) && !c.children.length));
      if (p.name === 'BusInterface') { const cs = child(p, 'Connectors'); if (cs && !cs.children.length) p.children = p.children.filter((c) => c !== cs); }
      if (p.name === 'ComObjectInstanceRef') {
        const cs = child(p, 'Connectors');
        if (cs && !child(cs, 'Send')) {
          const r = child(cs, 'Receive');
          if (r) { cs.children = [{ ...r, name: 'Send' }, ...cs.children.filter((c) => c !== r)]; }
        }
        if (cs && !cs.children.length) p.children = p.children.filter((c) => c !== cs);
      }
    };
    rec(inst);
  }
}

export function writeProjectInformation(ctx) {
  const { project, B, keepObjectPaths, warn, isNew, pi, inst, caps, ets5, schemaLabel, parent, idsAtStart, insertChild, setAttr, setReq } = ctx;
  const piBefore = { ...pi.attrs };
  if (isNew || (project.name ?? '') !== B.project.name) {
    const name = String(project.name ?? '').slice(0, NAME50);
    if (name !== (project.name ?? '')) warn('projectName', N_('Projektname auf {max} Zeichen gekürzt (Vorgabe der ETS).'), { max: NAME50 });
    setReq(pi, 'Name', name);
  }
  if (typeof project.guid === 'string' && GUID_RE.test(project.guid) && project.guid !== pi.attrs.Guid) setOrdered(pi, 'Guid', project.guid);
  {
    const want = gaStyleOf(project.groupAddresses);
    const have = pi.attrs.GroupAddressStyle ?? 'ThreeLevel';
    if (want !== 'Free' && have !== 'Free' && want !== have) setOrdered(pi, 'GroupAddressStyle', want);
  }
  if (isNew || (project.description ?? '') !== (B.project.description ?? '')) writeComment(pi, 'Comment', project.description ?? '', 18, setOrdered);
  if (project.charset && project.charset !== B.project.charset) {
    const cp = CODEPAGE_OF[project.charset] ?? null;
    if (cp !== project.charset) warn('codePage', N_('Zeichensatz „{charset}“ gibt es in der ETS nicht – als „{codePage}“ exportiert.'), { charset: project.charset, codePage: cp });
    setAttr(pi, 'CodePage', cp);
  }
  const piText = (k, v) => {
    if (v === undefined || v === null) return;
    const val = String(v).slice(0, PROJECT_NUMBER_MAX);
    if (val !== (pi.attrs[k] ?? '')) setOrdered(pi, k, val);
  };
  piText('ProjectNumber', project.projectNumber);
  piText('ContractNumber', project.contractNumber);
  const start = project.projectStart ?? (isNew ? project.created : undefined);
  if (start !== undefined && start !== null) {
    if (start === '') setOrdered(pi, 'ProjectStart', null);
    else if (etsTime(start) && !(pi.attrs.ProjectStart && sameTime(pi.attrs.ProjectStart, start))) setOrdered(pi, 'ProjectStart', etsTime(start));
  }
  if (project.projectEnd !== undefined && project.projectEnd !== null) {
    if (project.projectEnd === '') setOrdered(pi, 'ProjectEnd', null);
    else if (etsTime(project.projectEnd) && !(pi.attrs.ProjectEnd && sameTime(pi.attrs.ProjectEnd, project.projectEnd))) setOrdered(pi, 'ProjectEnd', etsTime(project.projectEnd));
  }
  if (STATUS.includes(project.status) && project.status !== (pi.attrs.CompletionStatus ?? COMPLETION_DEFAULT)) setOrdered(pi, 'CompletionStatus', project.status);
  if (project.projectType !== undefined && (project.projectType || PROJECT_TYPE_DEFAULT) !== (pi.attrs.ProjectType ?? PROJECT_TYPE_DEFAULT)) {
    if (!ets5) setOrdered(pi, 'ProjectType', project.projectType || null);
    else if (project.projectType) warn('projectType', N_('Projekt-Typ „{type}“ gibt es im Schema {schema} nicht – nicht exportiert.'), { type: project.projectType, schema: schemaLabel });
  }
  let todosChanged = false;
  if (project.todos !== undefined && project.todos !== null) {
    const norm = (list) => (list ?? []).map(({ description, status, objectPath }) => ({ description: String(description ?? ''), status: status === 'Accomplished' ? 'Accomplished' : 'Open', ...(objectPath !== undefined && objectPath !== '' && { objectPath: String(objectPath) }) }));
    const live = new Set();
    const collectLive = (e) => { if (e.attrs.Id) live.add(e.attrs.Id); e.children.forEach(collectLive); };
    collectLive(inst);
    const deadPath = (path) => String(path).split('/').some((seg) => idsAtStart.has(seg) && !live.has(seg));
    const want = norm(project.todos).map(({ objectPath, ...t }) => (objectPath !== undefined && !deadPath(objectPath) && (keepObjectPaths || resolveObjectPath(objectPath, project).ok) ? { ...t, objectPath } : t));
    if (JSON.stringify(want) !== JSON.stringify(norm(B.project.todos))) {
      todosChanged = true;
      const items = want.map((t) => el('ToDoItem', { Description: t.description, Status: t.status, ObjectPath: t.objectPath }));
      const cur = child(pi, 'ToDoItems');
      if (!items.length) { if (cur) pi.children = pi.children.filter((c) => c !== cur); } else {
        const box = cur ?? insertChild(pi, el('ToDoItems'));
        box.children = items;
        for (const c of items) parent.set(c, box);
      }
    }
  }
  let tagsChanged = false;
  if (project.tags !== undefined && project.tags !== null) {
    const want = cleanTags(project.tags);
    const curEl = child(pi, 'Tags');
    const have = tagsOfAttrs((curEl?.children ?? []).filter((c) => c.name === 'Tag').map((c) => c.attrs)).tags;
    if (JSON.stringify(want) !== JSON.stringify(have)) {
      if (ets5) warn('tags', N_('Tags gibt es im Schema {schema} nicht – nicht exportiert ({count}).'), { schema: schemaLabel, count: want.length });
      else {
        tagsChanged = true;
        if (curEl) pi.children = pi.children.filter((c) => c !== curEl);
        if (want.length) {
          const box = insertChild(pi, el('Tags'), 0);
          box.children = want.map((t) => el('Tag', { Color: t.color, Text: t.text }));
          for (const c of box.children) parent.set(c, box);
        }
      }
    } else if (ets5 && want.length) warn('tags', N_('Tags gibt es im Schema {schema} nicht – nicht exportiert ({count}).'), { schema: schemaLabel, count: want.length });
  }
  let certsChanged = false;
  if (Array.isArray(project.removedCertificates) && project.removedCertificates.length) {
    const curEl = child(pi, 'DeviceCertificates');
    const gone = new Set(project.removedCertificates.map((x) => String(x).toUpperCase()));
    for (const c of [...(curEl?.children ?? [])]) {
      if (c.name === 'DeviceCertificate' && gone.has(serialFromBase64(c.attrs.SerialNumber))) { curEl.children.splice(curEl.children.indexOf(c), 1); certsChanged = true; }
    }
    if (curEl && !curEl.children.length && certsChanged) pi.children.splice(pi.children.indexOf(curEl), 1);
  }
  if (Array.isArray(project.deviceCertificates) && project.deviceCertificates.length) {
    const curEl = child(pi, 'DeviceCertificates');
    const have = new Map((curEl?.children ?? []).filter((c) => c.name === 'DeviceCertificate').map((c) => [serialFromBase64(c.attrs.SerialNumber), c]));
    const todo = project.deviceCertificates.filter((c) => serialToBase64(c?.serialNumber) && typeof c.fdsk === 'string' && c.fdsk && have.get(String(c.serialNumber).toUpperCase())?.attrs.FDSK !== c.fdsk);
    if (todo.length && !caps.secure) warn('deviceCertificates', N_('Gerätezertifikate gibt es im Schema {schema} nicht – nicht exportiert ({count}).'), { schema: schemaLabel, count: todo.length });
    else if (todo.length) {
      certsChanged = true;
      const box = curEl ?? insertChild(pi, el('DeviceCertificates'));
      for (const c of todo) {
        const e = have.get(String(c.serialNumber).toUpperCase());
        if (e) setOrdered(e, 'FDSK', c.fdsk);
        else { const n = el('DeviceCertificate', { SerialNumber: serialToBase64(c.serialNumber), FDSK: c.fdsk }); box.children.push(n); parent.set(n, box); }
      }
    }
  }
  return { piBefore, todosChanged, tagsChanged, certsChanged };
}
