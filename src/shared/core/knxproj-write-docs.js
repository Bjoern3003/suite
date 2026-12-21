import { ETS_PROJECT_ID_RE } from './knxproj-write-helpers.js';
import { thaw, spliceXml } from './xml-splice.js';
import { SPLICE_SER, writeXml, el } from './xml-write.js';
import { child, parseXml } from './xml.js';

const nsOf = (schema) => `http://knx.org/xml/project/${schema}`;
const addFirst = (p, c) => { p.children.unshift(c); return c; };

export function openDocuments({ project, raw, ids, tool, schema, ets6Schema, now, stats }) {
  const spliceFailures = [];
  const count = (key) => { if (stats) stats[key]++; };
  const isNew = !raw;
  const ownId = typeof project.etsProjectId === 'string' && ETS_PROJECT_ID_RE.test(project.etsProjectId) ? project.etsProjectId : null;
  const projectId = isNew ? (ownId ?? ids.projectId) : (/<Project\s[^>]*Id="(P-[0-9A-Fa-f]{4})"/.exec(raw.projectXml ?? raw.installations[0]?.text ?? '')?.[1] ?? ids.projectId);
  const rootAttrs = { 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance', 'xmlns:xsd': 'http://www.w3.org/2001/XMLSchema', CreatedBy: tool.createdBy ?? 'OpenKNX Editor', ToolVersion: tool.toolVersion || undefined, xmlns: nsOf(schema || ets6Schema) };
  const knxOf = (text) => child(parseXml(text), 'KNX');
  const heldFiles = new Map();
  const workOf = (name, text) => {
    const h = raw?.held?.(name);
    const orig = h?.root ? child(h.root, 'KNX') : null;
    if (!orig?.span) return knxOf(text);
    const { copy, src } = thaw(orig);
    heldFiles.set(name, { h, orig, src });
    return copy;
  };
  const render = (name, doc) => {
    const held = heldFiles.get(name);
    if (held?.h.normal) {
      let mismatch = null;
      try {
        const r = spliceXml({ text: held.h.text, orig: held.orig, work: doc, src: held.src, ser: SPLICE_SER });
        if (raw.verify && r.root) {
          if (writeXml(doc, { bom: false }) !== r.text) mismatch = `Splice von ${name} weicht vom Schreiben der ganzen Datei ab`;
          else if (JSON.stringify(r.root) !== JSON.stringify(parseXml(r.text, { spans: true }))) mismatch = `Baum nach dem Splice von ${name} ist nicht der Parse des Texts`;
        }
        if (mismatch) throw new Error(mismatch);
        if (r.root) { count('spliced'); return { text: '\uFEFF' + r.text, splice: { plain: r.text, edits: r.edits, tree: r.root, base: held.h.text } }; }
      } catch (e) {
        if (mismatch) throw e;
        count('failed'); if (stats) stats.lastError = e;
        spliceFailures.push({ name, error: e });
      }
    }
    count(held ? 'full' : 'parsed');
    return { text: writeXml(doc) };
  };
  const pristineOf = (name, text) => { const t = raw?.tree?.(name); return t ? child(t, 'KNX') : knxOf(text); };
  const prjDoc = raw?.projectXml ? workOf('project.xml', raw.projectXml) : el('KNX', rootAttrs, [el('Project', { Id: projectId }, [el('ProjectInformation', {
    Name: '', GroupAddressStyle: 'ThreeLevel', LastModified: now, CompletionStatus: 'Editing', Guid: ids.guid ?? '', LastUsedPuid: '0',
  })])]);
  const instFiles = raw?.installations?.length ? raw.installations : [{ file: '0.xml', text: null }];
  const instDoc = instFiles[0].text ? workOf(instFiles[0].file, instFiles[0].text) : el('KNX', rootAttrs, [el('Project', { Id: projectId }, [el('Installations', {}, [
    el('Installation', { Name: '' }, [el('Topology'), el(Number(schema || ets6Schema) <= 13 ? 'Buildings' : 'Locations'), el('GroupAddresses', {}, [el('GroupRanges')]), el('Trades')])])])]);
  const prjEl = child(prjDoc, 'Project');
  const piFound = child(prjEl, 'ProjectInformation');
  const piCreated = !piFound;
  const pi = piFound ?? addFirst(prjEl, el('ProjectInformation', { Name: '', GroupAddressStyle: 'ThreeLevel', Guid: ids.guid ?? '', LastUsedPuid: '0' }));
  const inst = child(child(child(instDoc, 'Project'), 'Installations'), 'Installation');
  if (!inst) throw new Error('Projekt-XML ohne Installation');
  const prefix = `${projectId}-0`;
  return { isNew, ownId, projectId, prjDoc, instDoc, instFiles, prjEl, pi, piCreated, inst, prefix, render, pristineOf, spliceFailures };
}
