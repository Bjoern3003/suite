import { hasUsage } from './buildings.js';
import { walkFunctions } from './functions.js';
import { N_ } from './i18n.js';
import { usageKey } from './knxproj-read.js';
import { createFunctionWriter } from './knxproj-write-functions.js';
import { writeComment } from './knxproj-write-helpers.js';
import { usageStyle, SPACE_TYPE, etsUsage, STATUS, setOrdered } from './knxproj-write-maps.js';
import { COMPLETION_DEFAULT } from './project-info.js';
import { el } from './xml-write.js';
import { child } from './xml.js';

export function writeBuildings(ctx) {
  const { project, raw, B, spaceUsages, warn, inst, fileSchema, caps, schemaLabel, newId, newPuid, full, existing, insertChild, ensureChild, setAttr, setReq, arrange, used, sweepRemoved, devEls, lineIds, deletedDevIds } = ctx;
  const buildingsMode = fileSchema <= 13 || (!!child(inst, 'Buildings') && !child(inst, 'Locations'));
  const SPACE = buildingsMode ? 'BuildingPart' : 'Space';
  const locEl = ensureChild(inst, buildingsMode ? 'Buildings' : 'Locations');
  const usageOpts = caps.usageTags ? { style: usageStyle(locEl), spaceUsages, maxSu: caps.maxSpaceUsage, tags: true } : { style: 'su', spaceUsages, maxSu: caps.maxSpaceUsage, tags: false };
  const spaceEtsOf = new Map();
  const spaceElOf = new Map();
  const devSpace = new Map();
  const baseSpaceOf = new Map();
  for (const dev of project.devices ?? []) {
    const e = devEls.get(dev.id);
    if (!e) continue;
    const bd = dev.ets?.id ? B.devices.get(dev.ets.id) : null;
    baseSpaceOf.set(e.attrs.Id, bd ? bd.spaceEts ?? null : undefined);
  }
  const spaceEls = [];
  const baseUsage = (b, sEl) => {
    if (b.usage) return b.usage;
    const key = usageKey(sEl.attrs.Usage);
    return key && hasUsage(b.type) ? key : '';
  };
  const writeFunctions = createFunctionWriter(ctx);
  const buildSpace = (S) => {
    const b = S.ets?.id ? B.spaces.get(S.ets.id) : null;
    let sEl = existing(S.ets?.id, SPACE);
    if (!sEl) sEl = el(SPACE, { Type: SPACE_TYPE[S.type] ?? 'Room', Id: newId('BP'), Name: S.name ?? '', Puid: newPuid() });
    used.add(sEl);
    spaceEtsOf.set(S.id, sEl.attrs.Id);
    spaceElOf.set(sEl.attrs.Id, sEl);
    const isNewEl = !b;
    if (isNewEl || (S.name ?? '') !== (b.name ?? '')) setReq(sEl, 'Name', S.name ?? '');
    if (isNewEl || (S.number ?? '') !== (b.number ?? '')) setAttr(sEl, 'Number', S.number);
    if (isNewEl || (S.description ?? '') !== (b.description ?? '')) setAttr(sEl, 'Description', S.description);
    if ((S.comment ?? '') !== (b?.comment ?? '')) writeComment(sEl, 'Comment', S.comment ?? '', 16, setOrdered);
    if (isNewEl || (S.usage ?? '') !== baseUsage(b, sEl)) {
      const usage = buildingsMode ? null : etsUsage(S.usage, usageOpts);
      if (S.usage && !usage) warn('usageSchema', N_('Ort „{name}“: Die Nutzung gibt es im Schema {schema} nicht – nicht exportiert.'), { name: S.name ?? '', schema: schemaLabel });
      setAttr(sEl, 'Usage', usage);
    }
    if (STATUS.includes(S.status) && S.status !== (b?.status ?? '')) setOrdered(sEl, 'CompletionStatus', S.status === COMPLETION_DEFAULT ? null : S.status);
    if (isNewEl || (S.line ?? '') !== (b.line ?? '')) setAttr(sEl, 'DefaultLine', S.line ? lineIds.get(S.line) : null);
    const kidsEls = (S.spaces ?? []).map(buildSpace);
    arrange(sEl, SPACE, kidsEls);
    if (fnOn) writeFunctions(S, sEl);
    return sEl;
  };
  const fnOn = !raw || !!project.imported?.functions;
  if (fnOn) {
    const mark = (p) => {
      for (const c of p.children) {
        if (c.name !== 'Function') { mark(c); continue; }
        if (c.attrs.Id) B.mapped.add(c.attrs.Id);
        for (const r of c.children) if (r.name === 'GroupAddressRef' && r.attrs.Id && B.mapped.has(full(r.attrs.RefId ?? ''))) B.mapped.add(r.attrs.Id);
      }
    };
    mark(locEl);
    walkFunctions(project.buildings, (F) => {
      const e = existing(F.ets?.id, 'Function');
      if (e) used.add(e);
    });
  }
  for (const S of project.buildings?.spaces ?? []) spaceEls.push(buildSpace(S));
  arrange(locEl, SPACE, spaceEls);
  sweepRemoved(locEl, [SPACE]);
  for (const dev of project.devices ?? []) {
    const e = devEls.get(dev.id);
    if (e && dev.space && spaceEtsOf.has(dev.space)) devSpace.set(e.attrs.Id, spaceEtsOf.get(dev.space));
  }
  const placed = new Set();
  const walkRefs = (p) => {
    if (p.name === SPACE) {
      p.children = p.children.filter((c) => {
        if (c.name !== 'DeviceInstanceRef') return true;
        const d = c.attrs.RefId;
        if (deletedDevIds.has(d)) return false;
        if (!baseSpaceOf.has(d)) return true;
        const cur = devSpace.get(d) ?? null;
        const base = baseSpaceOf.get(d);
        if (cur === p.attrs.Id) { placed.add(d); return true; }
        const unmoved = base !== undefined && (cur ? cur === base : base === null || !B.spaces.has(base) || !canHold(p));
        return unmoved && (cur === null ? base === null || base === p.attrs.Id || !B.spaces.has(base) : true) ? keepOther(d, p) : false;
      });
    }
    for (const c of p.children) if (c.name === SPACE) walkRefs(c);
  };
  function keepOther(d, p) {
    const cur = devSpace.get(d) ?? null;
    const base = baseSpaceOf.get(d);
    if (cur) return cur === base || base === undefined;
    return base === null || base !== p.attrs.Id ? base === null : false;
  }
  function canHold(p) { return ['Room', 'Stairway', 'Corridor', 'DistributionBoard'].includes(p.attrs.Type); }
  walkRefs(locEl);
  for (const [d, sid] of devSpace) {
    if (placed.has(d)) continue;
    const sEl = spaceElOf.get(sid);
    if (sEl) insertChild(sEl, el('DeviceInstanceRef', { RefId: d }));
  }
  return { fnOn };
}
