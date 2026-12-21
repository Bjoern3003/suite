import { busAccessSchemaOk, isBusAccess } from './bus-access.js';
import { N_ } from './i18n.js';
import { mainSegmentOf } from './knxproj-read.js';
import { writeComment, usesLine } from './knxproj-write-helpers.js';
import { MEDIUM_REF, setOrdered, STATUS } from './knxproj-write-maps.js';
import { COMPLETION_DEFAULT } from './project-info.js';
import { doaToXml } from './rf-domain.js';
import { lineOf, lineDefaultName, ownLineName } from './topology.js';
import { el } from './xml-write.js';
import { kids, child } from './xml.js';

export function writeTopology(ctx) {
  const { project, B, t, warn, inst, fileSchema, ets5, parent, newId, reuseId, newPuid, puidFor, existing, insertChild, detach, ensureChild, setAttr, setReq, arrange, used, lineEls, lineIds, segEls, segDrops } = ctx;
  const topoEl = ensureChild(inst, 'Topology');
  const newLine = (address, medium) => (ets5
    ? el('Line', { Id: newId('L'), Address: String(address), Name: '', MediumTypeRefId: MEDIUM_REF[medium] ?? 'MT-0', Puid: newPuid() })
    : el('Line', { Id: newId('L'), Address: String(address), Puid: newPuid() }, [
      el('Segment', { Id: newId('S'), Number: '0', MediumTypeRefId: MEDIUM_REF[medium] ?? 'MT-0', Puid: newPuid() })]));
  const setLineName = (lineEl, name, def) => { if (ets5) setReq(lineEl, 'Name', name || def); else setAttr(lineEl, 'Name', name); };
  const newSegment = () => el('Segment', { Id: newId('S'), Number: '0', MediumTypeRefId: 'MT-0', Puid: newPuid() });
  const mainSeg = (lineEl) => mainSegmentOf(kids(lineEl, 'Segment'));
  const setMedium = (lineEl, medium) => {
    if (ets5 && !child(lineEl, 'Segment')) {
      if (MEDIUM_REF[medium]) setReq(lineEl, 'MediumTypeRefId', MEDIUM_REF[medium]);
      else if (!lineEl.attrs.MediumTypeRefId) setReq(lineEl, 'MediumTypeRefId', 'MT-0');
      return;
    }
    const seg = mainSeg(lineEl) ?? insertChild(lineEl, newSegment());
    if (MEDIUM_REF[medium]) setReq(seg, 'MediumTypeRefId', MEDIUM_REF[medium]);
  };
  const domainChange = (src, base, line) => {
    if (src.domainAddress === undefined) return undefined;
    const want = src.domainAddress || null;
    if (want === (base?.domainAddress ?? null)) return undefined;
    if (!want) return null;
    const xml = doaToXml(want);
    if (xml === null) { warn('domainAddress', N_('Linie {line}: Domänenadresse „{doa}“ ist ungültig (12 Hex-Ziffern) – nicht geschrieben.'), { line, doa: String(want) }); return undefined; }
    return xml;
  };
  const syncDomain = (lineEl, xml) => {
    if (xml === undefined) return;
    const seg = mainSeg(lineEl);
    if (seg) setOrdered(seg, 'DomainAddress', xml);
    else if (ets5) setOrdered(lineEl, 'DomainAddress', xml);
    else if (xml) setOrdered(insertChild(lineEl, newSegment()), 'DomainAddress', xml);
  };
  const holderOf = (le) => (ets5 ? mainSeg(le) ?? le : mainSeg(le) ?? insertChild(le, newSegment()));
  const inLine = (p, le) => (ets5 && p === le) || (p?.name === 'Segment' && parent.get(p) === le);
  const deviceLines = new Set((project.devices ?? []).map((d) => lineOf(d.address)).filter(Boolean));
  const lineDef = (line, medium) => lineDefaultName(line, medium, t);
  for (const A of project.topology?.areas ?? []) {
    for (const id of [A.ets?.line?.id, ...(A.lines ?? []).map((L) => L.ets?.id)]) { const le = existing(id, 'Line'); if (le) used.add(le); }
  }
  const writeSegments = (lineEl, src, lineKey) => {
    const want = [...(src.segments ?? [])].sort((x, y) => x.number - y.number);
    if (ets5) {
      if (want.length) warn('segments', N_('Linie {line}: Segmente gibt es erst ab Schema 21 (ETS6) – {count} Segment(e) nicht geschrieben, die Geräte stehen im Hauptsegment.'), { line: lineKey, count: want.length });
      return;
    }
    const byNo = new Map();
    segEls.set(lineEl, byNo);
    const keep = new Set();
    for (const S of want) {
      const bS = S.ets?.id ? B.segs.get(S.ets.id) : null;
      let sEl = existing(S.ets?.id, 'Segment');
      if (!sEl) {
        const id = reuseId('S', S.ets?.id);
        sEl = el('Segment', { Id: id, Name: S.name || undefined, Number: String(S.number), MediumTypeRefId: MEDIUM_REF[S.medium] ?? 'MT-0', Puid: puidFor(S, id) });
        { const d = domainChange(S, null, lineKey); if (d) setOrdered(sEl, 'DomainAddress', d); }
        writeComment(sEl, 'Comment', S.comment, 16, setOrdered);
        setOrdered(sEl, 'Description', S.description);
        if (STATUS.includes(S.status) && S.status !== COMPLETION_DEFAULT) setOrdered(sEl, 'CompletionStatus', S.status);
        const segs = kids(lineEl, 'Segment');
        const before = segs.filter((x) => Number(x.attrs.Number) < S.number).pop();
        insertChild(lineEl, sEl, before ? lineEl.children.indexOf(before) + 1 : segs.length ? lineEl.children.indexOf(segs[0]) : null);
      } else {
        if (bS && S.number !== bS.number) setReq(sEl, 'Number', S.number);
        if (!bS || (S.name ?? '') !== (bS.name ?? '')) setOrdered(sEl, 'Name', S.name);
        if (!bS || (S.description ?? '') !== (bS.description ?? '')) setOrdered(sEl, 'Description', S.description);
        if ((S.comment ?? '') !== (bS?.comment ?? '')) writeComment(sEl, 'Comment', S.comment ?? '', 16, setOrdered);
        if (STATUS.includes(S.status) && S.status !== (bS?.status ?? '')) setOrdered(sEl, 'CompletionStatus', S.status === COMPLETION_DEFAULT ? null : S.status);
        if ((!bS || S.medium !== bS.medium) && MEDIUM_REF[S.medium]) setReq(sEl, 'MediumTypeRefId', MEDIUM_REF[S.medium]);
        { const d = domainChange(S, bS, lineKey); if (d !== undefined) setOrdered(sEl, 'DomainAddress', d); }
      }
      used.add(sEl);
      keep.add(sEl);
      byNo.set(S.number, sEl);
    }
    for (const sEl of kids(lineEl, 'Segment')) if (!keep.has(sEl) && B.mapped.has(sEl.attrs.Id) && sEl !== mainSeg(lineEl)) segDrops.push({ lineEl, segEl: sEl });
  };
  const busAccessWant = () => {
    const v = project.backboneBusAccess;
    if (!busAccessSchemaOk(fileSchema) || v === undefined) return undefined;
    return v === null ? null : isBusAccess(v) ? v : undefined;
  };
  const writeBusAccess = (lineEl) => {
    const want = busAccessWant();
    if (want === undefined) return;
    const seg = mainSeg(lineEl);
    const cur = (seg && child(seg, 'BusAccess')) ?? child(lineEl, 'BusAccess');
    if (!want) { if (cur) detach(cur); return; }
    if (cur) { if (cur.attrs.Name !== want.name) cur.attrs.Name = want.name; if (cur.attrs.Parameter !== want.parameter) cur.attrs.Parameter = want.parameter; return; }
    insertChild(holderOf(lineEl), el('BusAccess', { Name: want.name, Parameter: want.parameter }));
  };
  const areaEls = [];
  for (const A of [...(project.topology?.areas ?? [])].sort((x, y) => x.address - y.address)) {
    const bA = A.ets?.id ? B.areas.get(A.ets.id) : null;
    let aEl = existing(A.ets?.id, 'Area');
    const s = !A.ets?.id ? B.synthAreas.get(A.address) : null;
    const synthOk = s && !aEl && (A.name ?? '') === (s.name ?? '') && (A.description ?? '') === (s.description ?? '') && A.medium === s.medium
      && !(A.lines ?? []).length && !(A.segments ?? []).length && !(A.comment ?? '') && !A.domainAddress && !(A.address === 0 && busAccessWant()) && !deviceLines.has(`${A.address}.0`) && !(project.buildings && usesLine(project.buildings, `${A.address}.0`));
    if (synthOk) continue;
    let mainEl = existing(A.ets?.line?.id, 'Line');
    if (aEl) used.add(aEl);
    if (mainEl) used.add(mainEl);
    const mainDef = lineDefaultName(`${A.address}.0`, A.medium, t);
    const bMain = bA;
    if (!aEl) {
      aEl = el('Area', ets5 ? { Id: newId('A'), Address: String(A.address), Name: A.areaName || A.name || mainDef, Puid: newPuid() } : { Id: newId('A'), Address: String(A.address), Puid: newPuid() });
      mainEl = newLine(0, A.medium);
      setLineName(mainEl, A.name, mainDef);
      setAttr(mainEl, 'Description', A.description);
      if (STATUS.includes(A.status)) setOrdered(mainEl, 'CompletionStatus', A.status === COMPLETION_DEFAULT ? null : A.status);
      if (ets5) setReq(aEl, 'Name', A.areaName || A.name || mainDef); else setOrdered(aEl, 'Name', A.areaName);
      writeComment(aEl, 'Comment', A.comment, 16, setOrdered);
      aEl.children.push(mainEl);
      parent.set(mainEl, aEl);
      used.add(aEl); used.add(mainEl);
    } else {
      if (!bA || A.address !== bA.address) setReq(aEl, 'Address', A.address);
      if ((A.comment ?? '') !== (bA?.comment ?? '')) writeComment(aEl, 'Comment', A.comment ?? '', 16, setOrdered);
      if (!bMain || (A.name ?? '') !== (bMain.name ?? '')) {
        if (mainEl) setLineName(mainEl, A.name, mainDef);
        else if (A.name) { mainEl = newLine(0, A.medium); setLineName(mainEl, A.name, mainDef); insertChild(aEl, mainEl, 0); used.add(mainEl); }
      }
      const target = mainEl ?? aEl;
      if (!bMain || (A.description ?? '') !== (bMain.description ?? '')) { setAttr(target, 'Description', A.description); if (target !== aEl && !A.description) setAttr(aEl, 'Description', ''); }
      if (STATUS.includes(A.status) && A.status !== (bMain?.status ?? '')) { setOrdered(target, 'CompletionStatus', A.status === COMPLETION_DEFAULT ? null : A.status); if (target !== aEl && A.status === COMPLETION_DEFAULT) setOrdered(aEl, 'CompletionStatus', null); }
      if (!mainEl && (deviceLines.has(`${A.address}.0`) || usesLine(project.buildings, `${A.address}.0`))) {
        mainEl = newLine(0, A.medium);
        if (ets5) setLineName(mainEl, A.name, mainDef);
        insertChild(aEl, mainEl, 0);
        used.add(mainEl);
      } else if (mainEl && (!bMain || A.medium !== bMain.medium)) {
        setMedium(mainEl, A.medium);
        if (ets5 && !ownLineName(mainEl.attrs.Name, `${A.address}.0`, t)) setLineName(mainEl, '', mainDef);
      }
      if (A.areaName !== undefined && (A.areaName ?? '') !== (aEl.attrs.Name ?? '')) { if (ets5) setReq(aEl, 'Name', A.areaName || A.name || mainDef); else setOrdered(aEl, 'Name', A.areaName); }
    }
    if (!mainEl && !ets5 && (A.segments ?? []).length) { mainEl = newLine(0, A.medium); insertChild(aEl, mainEl, 0); used.add(mainEl); }
    if (!mainEl && A.address === 0 && busAccessWant()) { mainEl = newLine(0, A.medium); insertChild(aEl, mainEl, 0); used.add(mainEl); }
    if (mainEl && A.address === 0) writeBusAccess(mainEl);
    const domA = domainChange(A, bMain, `${A.address}.0`);
    if (!mainEl && domA) { mainEl = newLine(0, A.medium); if (ets5) setLineName(mainEl, A.name, mainDef); insertChild(aEl, mainEl, 0); used.add(mainEl); }
    if (mainEl) syncDomain(mainEl, domA);
    if (mainEl) { lineEls.set(`${A.address}.0`, mainEl); lineIds.set(`${A.address}.0`, mainEl.attrs.Id); writeSegments(mainEl, A, `${A.address}.0`); }
    const wanted = mainEl ? [mainEl] : [];
    for (const L of [...(A.lines ?? [])].sort((x, y) => x.address - y.address)) {
      const bL = L.ets?.id ? B.lines.get(L.ets.id) : null;
      let lEl = existing(L.ets?.id, 'Line');
      if (!lEl) {
        lEl = newLine(L.address, L.medium);
        setLineName(lEl, L.name, lineDef(`${A.address}.${L.address}`, L.medium));
        setAttr(lEl, 'Description', L.description);
        if (STATUS.includes(L.status)) setOrdered(lEl, 'CompletionStatus', L.status === COMPLETION_DEFAULT ? null : L.status);
        writeComment(lEl, 'Comment', L.comment, 16, setOrdered);
      } else {
        if ((L.comment ?? '') !== (bL?.comment ?? '')) writeComment(lEl, 'Comment', L.comment ?? '', 16, setOrdered);
        if (!bL || L.address !== bL.address) setReq(lEl, 'Address', L.address);
        if (!bL || (L.name ?? '') !== (bL.name ?? '')) setLineName(lEl, L.name, lineDef(`${A.address}.${L.address}`, L.medium));
        if (!bL || (L.description ?? '') !== (bL.description ?? '')) setAttr(lEl, 'Description', L.description);
        if (STATUS.includes(L.status) && L.status !== (bL?.status ?? '')) setOrdered(lEl, 'CompletionStatus', L.status === COMPLETION_DEFAULT ? null : L.status);
        if (!bL || L.medium !== bL.medium) setMedium(lEl, L.medium);
        if (ets5 && bL && L.medium !== bL.medium && !ownLineName(lEl.attrs.Name, `${A.address}.${L.address}`, t)) setLineName(lEl, '', lineDef(`${A.address}.${L.address}`, L.medium));
      }
      used.add(lEl);
      syncDomain(lEl, domainChange(L, bL, `${A.address}.${L.address}`));
      writeSegments(lEl, L, `${A.address}.${L.address}`);
      lineEls.set(`${A.address}.${L.address}`, lEl);
      lineIds.set(`${A.address}.${L.address}`, lEl.attrs.Id);
      wanted.push(lEl);
    }
    arrange(aEl, 'Line', wanted, { keepOrder: true });
    areaEls.push(aEl);
  }
  arrange(topoEl, 'Area', areaEls, { keepOrder: true });
  return { topoEl, holderOf, inLine };
}
