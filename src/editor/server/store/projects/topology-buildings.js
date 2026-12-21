
import { canContain, findSpace, hasUsage, isSpaceType, isUsage, newSpace, remapSpaceLines, SPACE_TYPES, subtreeIds, typeIn, typeOne, usageWriteState, walk } from '../../../../shared/core/buildings.js';
import { gaOf } from '../../../../shared/core/group-addresses.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { doaRuleViolation, formatDoa, isValidDoa, newUniqueDoa, parseDoa, secureRng, takenDoas } from '../../../../shared/core/rf-domain.js';
import { ETS5_SCHEMA } from '../../../../shared/core/schema-caps.js';
import { usageMinSchema } from '../../../../shared/core/schema-need.js';
import { devicesInArea, devicesOnLine, devicesOnSegment, findArea, findLine, findSegment, lineLabel, lineOf, newArea, newLine, newSegment, nextFreeArea, nextFreeLine, nextFreeSegment, segmentLabel, segmentsOf } from '../../../../shared/core/topology.js';
import { allowedChildMedia, CHILD_LABELS, CHILD_NOT_ALLOWED, defaultChildMedium, hasChildren, mediaOptionsFor, mediumOf, MEDIUM_NOT_ALLOWED, parentOfLine, RF_HAS_CHILDREN } from '../../../../shared/core/topology-media.js';
import { moveTunnels } from '../../../../shared/core/tunnels.js';
import { createFunctionStore } from '../functions.js';
import { isId, newId, now, StoreError } from './base.js';
import { checkAreaAddress, checkComment, checkIndex, checkLineAddress, checkLineTarget, checkMedium, checkName, checkNumber, checkSegmentNumber, checkStatus, checkText, KEEP, requireSegments, resetLoaded, resetMediumConfig } from './checks.js';
import { late } from './ctx.js';

export function createTopology(ctx) {
  const { autoGroupKeys, channelsOfDevice, deviceModels, fastAckAround, fastAckRelease, discardDeviceFiles, duplicateDevice, gasAffected, readProject, saveProject } = late(ctx, 'autoGroupKeys', 'channelsOfDevice', 'deviceModels', 'fastAckAround', 'fastAckRelease', 'discardDeviceFiles', 'duplicateDevice', 'gasAffected', 'readProject', 'saveProject');

  function checkNewChild(parent, child, medium) {
    const list = allowedChildMedia(parent, child);
    if (!list.length) throw new StoreError(400, CHILD_NOT_ALLOWED, { code: 'childNotAllowed' }, { child: (tr) => tr(CHILD_LABELS[child]) });
    if (medium === undefined) return defaultChildMedium(parent, child);
    if (!list.includes(medium)) throw new StoreError(400, MEDIUM_NOT_ALLOWED, { code: 'mediumNotAllowed' }, { medium, allowed: list.join(', ') });
    return medium;
  }
  function checkMediumUpdate(kind, parent, el, medium) {
    if (medium === undefined || medium === (mediumOf(el) ?? 'TP')) return;
    if (medium === 'RF' && hasChildren(el)) throw new StoreError(409, RF_HAS_CHILDREN, { code: 'rfHasChildren' });
    const list = mediaOptionsFor(kind, parent, mediumOf(el));
    if (!list.includes(medium)) throw new StoreError(400, MEDIUM_NOT_ALLOWED, { code: 'mediumNotAllowed' }, { medium, allowed: list.join(', ') });
  }

  function getTopology(prj) { return readProject(prj).topology; }

  function hasLine(prj, line) {
    try { return findLine(readProject(prj).topology, line) !== null; } catch { return null; }
  }

  function findAreaOr404(p, b) {
    const area = findArea(p.topology, checkAreaAddress(b));
    if (!area) throw new StoreError(404, 'Bereich nicht gefunden.');
    return area;
  }
  function findLineOr404(p, line) {
    const ln = checkLineAddress(line);
    const [b, l] = ln.split('.').map(Number);
    const area = findArea(p.topology, b);
    const found = area?.lines.find((x) => x.address === l);
    if (!found) throw new StoreError(404, 'Linie nicht gefunden.');
    return { area, line: found };
  }
  function moveDevices(p, match, rewrite) {
    const moves = [];
    for (const d of p.devices) {
      if (!d.address && d.parkedOn && match(`${d.parkedOn}.0`)) {
        const was = d.parkedOn;
        d.parkedOn = rewrite(`${d.parkedOn}.0`).split('.').slice(0, 2).join('.');
        moves.push({ dv: d, oldLine: was, newLine: d.parkedOn, parked: true });
      }
      if (!d.address || !match(d.address)) continue;
      const was = lineOf(d.address);
      d.address = rewrite(d.address);
      resetLoaded(d, 'address');
      moves.push({ dv: d, oldLine: was, newLine: lineOf(d.address) });
      d.modified = now();
    }
    const r = moveTunnels(p.devices, moves, p.etsSchema);
    if (r.error) throw new StoreError(409, r.error.text, { code: 'tunnelLineFull' }, r.error.params);
    for (const d of r.changed) {
      resetLoaded(d, 'config');
      if (moves.find((m) => m.dv === d)?.parked) d.modified = now();
    }
  }
  const fieldsOf = ({ name, description, medium, areaName, status, comment, domainAddress }) => ({
    domainAddress: checkDoa(domainAddress),
    name: typeof name === 'string' && !name.trim() ? '' : checkName(name, false), description: checkText(description), medium: checkMedium(medium),
    areaName: areaName === undefined ? undefined : (areaName === null || areaName === '') ? '' : checkName(areaName, false),
    status: checkStatus(status),
    comment: checkComment(comment),
  });
  function checkDoa(doa) {
    if (doa === undefined) return undefined;
    if (!isValidDoa(doa)) throw new StoreError(400, 'Ungültige Domänenadresse (12 Hexadezimalziffern, z. B. 00FA:BD7BD613; mindestens 0001:00000000, nicht nur F).');
    return parseDoa(doa);
  }
  function checkDoaTarget(target, f) {
    if (f.domainAddress !== undefined && (f.medium ?? target.medium) !== 'RF') throw new StoreError(400, 'Nur Elemente mit Medium RF haben eine Domänenadresse.');
  }
  function applyDoa(target, f, ctx = {}) {
    checkDoaTarget(target, f);
    const medium = f.medium ?? target.medium ?? 'TP';
    if (f.domainAddress !== undefined) {
      const v = ctx.topology && f.domainAddress !== target.domainAddress ? doaRuleViolation(ctx.topology, target, f.domainAddress, ctx.area ?? null, medium) : null;
      if (v?.reason === 'subline') throw new StoreError(400, 'Die RF-Linien eines RF-Bereichs tragen die Domänenadresse der Hauptlinie ({doa}).', { code: 'doaSubline' }, { doa: formatDoa(v.main) });
      if (v?.reason === 'taken') throw new StoreError(409, 'Die Domänenadresse {doa} ist im Projekt schon vergeben.', { code: 'doaTaken' }, { doa: formatDoa(f.domainAddress) });
      target.domainAddress = f.domainAddress;
    } else if (f.medium === 'RF' && ((target.medium ?? 'TP') !== 'RF' || !target.domainAddress)) {
      const main = ctx.area && String(ctx.area.medium ?? '').toUpperCase() === 'RF' ? parseDoa(String(ctx.area.domainAddress ?? '')) : null;
      if (main) target.domainAddress = main;
      else {
        const d = newUniqueDoa(takenDoas(ctx.topology, target), secureRng);
        if (!d) throw new StoreError(409, 'Es konnte keine freie Domänenadresse erzeugt werden (100 Versuche).', { code: 'doaNoneFree' });
        target.domainAddress = d;
      }
    }
  }
  function resetForDoa(devs) {
    for (const d of devs) if (resetMediumConfig(d, 'domainAddress')) d.modified = now();
  }
  function checkMediumChange(target, f, devs, label) {
    if (f.medium === undefined || f.medium === (target.medium ?? 'TP') || !devs.length) return;
    throw new StoreError(400, N_('Medientyp ändern – Validierung fehlgeschlagen: Das Ändern des Medientyps von „{label}“ ist fehlgeschlagen. Der Medientyp eines Segments kann nur geändert werden, wenn es kein Gerät enthält.'), { code: 'mediumHasDevices' }, { label });
  }
  const lineRest = (rest) => {
    if (rest.areaName !== undefined) throw new StoreError(400, 'Nur Bereiche haben einen Bereichsnamen.');
    return rest;
  };
  function applyFields(target, f, ctx) {
    applyDoa(target, f, ctx);
    if (f.areaName !== undefined) target.areaName = f.areaName;
    if (f.name !== undefined) target.name = f.name;
    if (f.description !== undefined) target.description = f.description;
    if (f.medium !== undefined) target.medium = f.medium;
    if (f.status !== undefined) target.status = f.status;
    if (f.comment !== undefined) { if (f.comment) target.comment = f.comment; else delete target.comment; }
  }

  function addArea(prj, { address, ...rest } = {}, { t = KEEP } = {}) {
    const p = readProject(prj);
    const f = fieldsOf(rest, p);
    f.medium = checkNewChild(parentOfLine(p.topology, '0.0'), 'area', f.medium);
    let b = checkAreaAddress(address);
    if (b === undefined) {
      b = nextFreeArea(p.topology);
      if (b === null) throw new StoreError(409, 'Es sind bereits alle 15 Bereiche angelegt.');
    }
    if (findArea(p.topology, b)) throw new StoreError(409, 'Bereich {area} gibt es bereits ({label}).', {}, { area: b, label: (tr) => lineLabel(p.topology, `${b}.0`, tr) });
    const area = newArea(b);
    applyFields(area, f, { topology: p.topology });
    p.topology.areas.push(area);
    p.topology.areas.sort((x, y) => x.address - y.address);
    saveProject(p, { t });
    return area;
  }

  function updateArea(prj, b, { address, ...rest } = {}) {
    const p = readProject(prj);
    const area = findAreaOr404(p, b);
    const f = fieldsOf(rest, p);
    checkDoaTarget(area, f);
    checkMediumUpdate(area.address === 0 ? 'backbone' : 'area', null, area, f.medium);
    checkMediumChange(area, f, devicesOnLine(p.devices, `${area.address}.0`), (tr) => lineLabel(p.topology, `${area.address}.0`, tr));
    const to = checkAreaAddress(address);
    fastAckAround(prj, p, p.devices, () => {
    if (to !== undefined && to !== area.address) {
      if (area.address === 0 || to === 0) throw new StoreError(409, 'Die Adresse des Backbones (Bereich 0) ist fest.');
      if (findArea(p.topology, to)) throw new StoreError(409, 'Bereich {area} gibt es bereits ({label}).', {}, { area: to, label: (tr) => lineLabel(p.topology, `${to}.0`, tr) });
      const from = area.address;
      moveDevices(p, (a) => +a.split('.')[0] === from, (a) => [to, ...a.split('.').slice(1)].join('.'));
      remapSpaceLines(p.buildings, (ln) => (+ln.split('.')[0] === from ? `${to}.${ln.split('.')[1]}` : ln));
      area.address = to;
      p.topology.areas.sort((x, y) => x.address - y.address);
    }
    const doaBefore = area.domainAddress;
    applyFields(area, f, { topology: p.topology });
    if (area.domainAddress !== doaBefore) {
      resetForDoa(devicesOnLine(p.devices, `${area.address}.0`));
      if (String(area.medium ?? '').toUpperCase() === 'RF') {
        for (const ln of area.lines ?? []) {
          if (String(ln.medium ?? '').toUpperCase() === 'RF' && ln.domainAddress !== area.domainAddress) { ln.domainAddress = area.domainAddress; resetForDoa(devicesOnSegment(p.devices, `${area.address}.${ln.address}`, null)); }
        }
      }
    }
    });
    saveProject(p);
    return area;
  }

  function removeArea(prj, b) {
    const p = readProject(prj);
    const area = findAreaOr404(p, b);
    if (area.address === 0) throw new StoreError(409, 'Der Backbone (Bereich 0) kann nicht gelöscht werden.');
    const n = devicesInArea(p.devices, area.address).length;
    if (n) {
      throw new StoreError(409, n === 1
        ? N_('Bereich {area} enthält 1 Gerät und kann nicht gelöscht werden. Geräte vorher auf eine andere Linie verschieben oder löschen.')
        : N_('Bereich {area} enthält {n} Geräte und kann nicht gelöscht werden. Geräte vorher auf eine andere Linie verschieben oder löschen.'),
      { devices: n }, { area: area.address, n });
    }
    p.topology.areas = p.topology.areas.filter((x) => x !== area);
    const spaces = remapSpaceLines(p.buildings, (ln) => (+ln.split('.')[0] === area.address ? null : ln));
    saveProject(p);
    return { removed: area, spaces };
  }

  function addLine(prj, b, { address, ...rest } = {}, { t = KEEP } = {}) {
    const p = readProject(prj);
    const area = findAreaOr404(p, b);
    const f = fieldsOf(lineRest(rest), p);
    f.medium = checkNewChild({ kind: 'area', medium: mediumOf(area) }, 'line', f.medium);
    let l;
    if (address === undefined) {
      l = nextFreeLine(area);
      if (l === null) throw new StoreError(409, 'Bereich {area} hat bereits alle 15 Linien.', {}, { area: area.address });
    } else {
      const ln = checkLineAddress(address, area.address);
      if (+ln.split('.')[0] !== area.address) throw new StoreError(400, 'Die Linie gehört nicht zu diesem Bereich.');
      l = +ln.split('.')[1];
    }
    if (area.lines.some((x) => x.address === l)) throw new StoreError(409, 'Linie {line} gibt es bereits ({label}).', {}, { line: `${area.address}.${l}`, label: (tr) => lineLabel(p.topology, `${area.address}.${l}`, tr) });
    const line = newLine(l);
    applyFields(line, f, { topology: p.topology, area });
    area.lines.push(line);
    area.lines.sort((x, y) => x.address - y.address);
    saveProject(p, { t });
    return { ...line, line: `${area.address}.${l}` };
  }

  function updateLine(prj, lineAddr, { address, ...rest } = {}) {
    const p = readProject(prj);
    const { area, line } = findLineOr404(p, lineAddr);
    const f = fieldsOf(lineRest(rest), p);
    const from = `${area.address}.${line.address}`;
    checkDoaTarget(line, f);
    checkMediumUpdate('line', { kind: 'area', medium: mediumOf(area) }, line, f.medium);
    checkMediumChange(line, f, devicesOnSegment(p.devices, from, null), (tr) => lineLabel(p.topology, from, tr));
    const to = checkLineAddress(address, area.address);
    let target = area;
    const doaBefore = line.domainAddress;
    fastAckAround(prj, p, p.devices, () => {
    if (to !== undefined && to !== from) {
      const [tb, tl] = to.split('.').map(Number);
      target = findArea(p.topology, tb);
      if (!target) throw new StoreError(404, 'Bereich {area} gibt es nicht.', {}, { area: tb });
      if (target.lines.some((x) => x.address === tl)) throw new StoreError(409, 'Linie {line} gibt es bereits ({label}).', {}, { line: to, label: (tr) => lineLabel(p.topology, to, tr) });
      moveDevices(p, (a) => lineOf(a) === from, (a) => `${to}.${a.split('.')[2]}`);
      remapSpaceLines(p.buildings, (ln) => (ln === from ? to : ln));
      area.lines = area.lines.filter((x) => x !== line);
      line.address = tl;
      target.lines.push(line);
      target.lines.sort((x, y) => x.address - y.address);
      const isRf = (x) => String(x?.medium ?? '').toUpperCase() === 'RF';
      if (isRf({ medium: f.medium ?? line.medium }) && f.domainAddress === undefined) {
        if (isRf(target) && !isRf(area) && target.domainAddress) line.domainAddress = target.domainAddress;
        else if (isRf(target) && isRf(area) && target !== area && target.domainAddress) line.domainAddress = target.domainAddress;
        else if (!isRf(target) && isRf(area)) {
          const d = newUniqueDoa(takenDoas(p.topology, line), secureRng);
          if (!d) throw new StoreError(409, 'Es konnte keine freie Domänenadresse erzeugt werden (100 Versuche).', { code: 'doaNoneFree' });
          line.domainAddress = d;
        }
      }
    }
    applyFields(line, f, { topology: p.topology, area: target });
    });
    if (line.domainAddress !== doaBefore) resetForDoa(devicesOnSegment(p.devices, `${target.address}.${line.address}`, null));
    saveProject(p);
    return { ...line, line: `${target.address}.${line.address}` };
  }

  function removeLine(prj, lineAddr) {
    const p = readProject(prj);
    const { area, line } = findLineOr404(p, lineAddr);
    const addr = `${area.address}.${line.address}`;
    const n = devicesOnLine(p.devices, addr).length;
    if (n) {
      throw new StoreError(409, n === 1
        ? N_('Linie {line} enthält 1 Gerät und kann nicht gelöscht werden. Geräte vorher auf eine andere Linie verschieben oder löschen.')
        : N_('Linie {line} enthält {n} Geräte und kann nicht gelöscht werden. Geräte vorher auf eine andere Linie verschieben oder löschen.'),
      { devices: n }, { line: addr, n });
    }
    area.lines = area.lines.filter((x) => x !== line);
    const spaces = remapSpaceLines(p.buildings, (ln) => (ln === addr ? null : ln));
    saveProject(p);
    return { removed: { ...line, line: addr }, spaces };
  }

  function segmentTarget(p, lineAddr) {
    const ln = checkLineTarget(lineAddr);
    const line = findLine(p.topology, ln);
    if (!line) throw new StoreError(404, 'Linie nicht gefunden.');
    return { ln, line };
  }
  const segmentFields = ({ name, description, medium, status, comment, domainAddress }) => ({
    domainAddress: checkDoa(domainAddress), name: typeof name === 'string' && !name.trim() ? '' : checkName(name, false), description: checkText(description), medium: checkMedium(medium), status: checkStatus(status), comment: checkComment(comment),
  });
  function applySegment(seg, f, ctx) {
    applyDoa(seg, f, ctx);
    for (const k of ['name', 'description', 'medium', 'comment']) if (f[k] !== undefined) seg[k] = f[k];
    if (f.status !== undefined) seg.status = f.status;
  }
  function findSegmentOr404(p, lineAddr, number) {
    const { ln, line } = segmentTarget(p, lineAddr);
    const seg = findSegment(line, checkSegmentNumber(number));
    if (!seg) throw new StoreError(404, 'Segment nicht gefunden.');
    return { ln, line, seg };
  }

  function addSegment(prj, lineAddr, rest = {}) {
    const p = readProject(prj);
    requireSegments(p);
    const { ln, line } = segmentTarget(p, lineAddr);
    const f = segmentFields(rest);
    f.medium = checkNewChild(parentOfLine(p.topology, ln), 'segment', f.medium);
    const number = nextFreeSegment(line);
    if (number === null) throw new StoreError(409, 'Linie {line} hat bereits 128 Segmente.', { code: 'segmentsFull' }, { line: ln });
    const seg = newSegment(number);
    applySegment(seg, f, { topology: p.topology });
    line.segments = [...segmentsOf(line), seg].sort((x, y) => x.number - y.number);
    saveProject(p);
    return { ...seg, line: ln };
  }

  function updateSegment(prj, lineAddr, number, rest = {}) {
    const p = readProject(prj);
    requireSegments(p);
    const { ln, seg } = findSegmentOr404(p, lineAddr, number);
    checkMediumUpdate('segment', parentOfLine(p.topology, ln), seg, segmentFields(rest).medium);
    checkMediumChange(seg, segmentFields(rest), devicesOnSegment(p.devices, ln, seg.number), (tr) => segmentLabel(ln, seg, tr));
    const doaBefore = seg.domainAddress;
    fastAckAround(prj, p, p.devices, () => applySegment(seg, segmentFields(rest), { topology: p.topology }));
    if (seg.domainAddress !== doaBefore) resetForDoa(devicesOnSegment(p.devices, ln, seg.number));
    saveProject(p);
    return { ...seg, line: ln };
  }

  function removeSegment(prj, lineAddr, number, { devices: expected } = {}) {
    const p = readProject(prj);
    requireSegments(p);
    const { ln, line, seg } = findSegmentOr404(p, lineAddr, number);
    const devs = devicesOnSegment(p.devices, ln, seg.number);
    if (expected !== undefined && expected !== devs.length) {
      throw new StoreError(409, N_('Das Segment hat sich geändert: es enthält jetzt {n} statt der bestätigten {expected} Geräte – nichts gelöscht.'), { code: 'segmentChanged' }, { n: devs.length, expected });
    }
    if (devs.length && expected === undefined) {
      throw new StoreError(409, devs.length === 1
        ? N_('Segment {segment} enthält 1 Gerät und kann nicht gelöscht werden. Geräte vorher in ein anderes Segment verschieben oder mitlöschen.')
        : N_('Segment {segment} enthält {n} Geräte und kann nicht gelöscht werden. Geräte vorher in ein anderes Segment verschieben oder mitlöschen.'),
      { code: 'segmentNotEmpty', devices: devs.length }, { segment: (tr) => segmentLabel(ln, seg, tr), n: devs.length });
    }
    const gas = new Set(devs.flatMap((d) => [...gasAffected(prj, p, d)]));
    fastAckRelease(prj, p, devs);
    p.devices = p.devices.filter((d) => !devs.includes(d));
    line.segments = segmentsOf(line).filter((x) => x !== seg);
    if (!line.segments.length) delete line.segments;
    if (devs.length) autoGroupKeys(prj, p, gas);
    saveProject(p);
    for (const d of devs) discardDeviceFiles(prj, d.id);
    return { removed: { ...seg, line: ln }, devices: devs.map((d) => d.id) };
  }

  function getBuildings(prj) { return readProject(prj).buildings; }

  function findSpaceOr404(p, id) {
    if (!isId(id)) throw new StoreError(400, 'Ungültige Ortskennung.');
    const found = findSpace(p.buildings, id);
    if (!found) throw new StoreError(404, 'Ort nicht gefunden.');
    return found;
  }
  function checkSpaceType(type) {
    if (!isSpaceType(type)) throw new StoreError(400, 'Ungültiger Typ (erlaubt: {allowed}).', {}, { allowed: SPACE_TYPES.map((t) => t.key).join(', ') });
    return type;
  }
  function checkUsage(usage, type, p = null, current = '') {
    if (usage === undefined) return undefined;
    if (typeof usage !== 'string' || !isUsage(usage)) throw new StoreError(400, 'Ungültige Nutzung.');
    if (usage && !hasUsage(type)) throw new StoreError(400, '{what} hat keine Nutzung (nur Raum, Treppenhaus und Flur).', {}, { what: (t) => typeOne(type, t) });
    if (usage && usage !== current && p && p.etsSchema !== undefined && usageWriteState(usage, p.etsSchema) === 'none') {
      const need = usageMinSchema(usage);
      if (p.etsSchema <= ETS5_SCHEMA || need === null) throw new StoreError(409, N_('Diese Nutzung gibt es nur in ETS6-Projekten. Projekt auf ETS6 anheben, um sie zu setzen.'), { code: 'usageNotInSchema' });
      throw new StoreError(409, N_('Diese Nutzung gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.'), { code: 'usageNotInSchema' }, { schema: need });
    }
    return usage;
  }
  function checkSpaceLine(p, line) {
    if (line === undefined) return undefined;
    if (line === null || line === '') return null;
    const ln = checkLineTarget(line);
    if (!findLine(p.topology, ln)) throw new StoreError(400, 'Linie {line} gibt es in der Topologie nicht.', {}, { line: ln });
    return ln;
  }
  function checkNesting(parentType, type) {
    if (!canContain(parentType, type)) throw new StoreError(400, '{what} kann nicht in {where} liegen.', {}, { what: (t) => typeOne(type, t), where: (t) => typeIn(parentType, t) });
  }
  const childrenOf = (p, parent) => (parent ? parent.spaces : p.buildings.spaces);

  function addSpace(prj, { parent = null, type, name, number, description, usage, line, status } = {}, { t = KEEP } = {}) {
    const p = readProject(prj);
    checkSpaceType(type);
    const par = parent === null || parent === '' ? null : findSpaceOr404(p, parent).space;
    checkNesting(par?.type ?? null, type);
    const n = typeof name === 'string' && !name.trim() ? undefined : checkName(name, false);
    const f = { number: checkNumber(number), description: checkText(description), usage: checkUsage(usage, type, p), status: checkStatus(status) };
    const ln = checkSpaceLine(p, line);
    const ids = new Set();
    walk(p.buildings, (s) => ids.add(s.id));
    let id;
    do id = newId(); while (ids.has(id));
    const space = newSpace(id, type, {}, t);
    if (n !== undefined) space.name = n;
    for (const [k, v] of Object.entries(f)) if (v !== undefined) space[k] = v;
    if (ln) space.line = ln;
    childrenOf(p, par).push(space);
    saveProject(p);
    return space;
  }

  function updateSpace(prj, id, { type, name, number, description, usage, line, status, comment, parent, index } = {}) {
    const p = readProject(prj);
    const found = findSpaceOr404(p, id);
    const { space } = found;
    if (type !== undefined && type !== space.type) throw new StoreError(400, 'Der Typ eines Orts kann nicht geändert werden.');
    const f = { name: checkName(name, false), number: checkNumber(number), description: checkText(description), usage: checkUsage(usage, space.type, p, space.usage ?? ''), status: checkStatus(status), comment: checkComment(comment) };
    const ln = checkSpaceLine(p, line);
    let target = found.parent;
    if (parent !== undefined) {
      target = parent === null || parent === '' ? null : findSpaceOr404(p, parent).space;
      if (target && subtreeIds(space).includes(target.id)) throw new StoreError(400, 'Ein Ort kann nicht in sich selbst oder einen seiner Unterorte verschoben werden.');
      if (target !== found.parent) checkNesting(target?.type ?? null, space.type);
    }
    const from = childrenOf(p, found.parent);
    const to = childrenOf(p, target);
    const at = checkIndex(index, to === from ? to.length - 1 : to.length);
    if (to !== from || at !== undefined) {
      from.splice(from.indexOf(space), 1);
      to.splice(at ?? to.length, 0, space);
    }
    for (const [k, v] of Object.entries(f)) if (v !== undefined) { if (k === 'comment' && !v) delete space.comment; else space[k] = v; }
    if (ln === null) delete space.line;
    else if (ln !== undefined) space.line = ln;
    saveProject(p);
    return space;
  }

  function removeSpace(prj, id) {
    const p = readProject(prj);
    const { space, parent } = findSpaceOr404(p, id);
    const removed = subtreeIds(space);
    const ids = new Set(removed);
    const list = childrenOf(p, parent);
    const affected = p.devices.filter((d) => d.space !== undefined && ids.has(d.space));
    list.splice(list.indexOf(space), 1);
    for (const d of affected) { delete d.space; d.modified = now(); }
    saveProject(p);
    return { removed, devices: affected.map((d) => d.id) };
  }

  const fx = createFunctionStore({
    readProject, saveProject, newId, isId, gaOf, StoreError,
    check: { name: checkName, number: checkNumber, text: checkText, comment: checkComment, status: checkStatus, index: checkIndex },
    deviceChannels: (prj, p, dev) => channelsOfDevice(prj, p.devices.find((x) => x.id === dev), deviceModels(prj)),
    duplicateDevice, discardDeviceFiles,
  });

  return { addArea, addLine, addSegment, addSpace, findSpaceOr404, fx, getBuildings, getTopology, hasLine, removeArea, removeLine, removeSegment, removeSpace, updateArea, updateLine, updateSegment, updateSpace };
}
