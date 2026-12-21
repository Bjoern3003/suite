
import { N_ } from './i18n.js';
import { emptyBaseline } from './knxproj-baseline.js';
import { walkGroupAddresses } from './knxproj-read.js';
import { writeBuildings } from './knxproj-write-buildings.js';
import { createWriteContext } from './knxproj-write-ctx.js';
import { writeDevices } from './knxproj-write-devices.js';
import { openDocuments } from './knxproj-write-docs.js';
import { writeTrades } from './knxproj-write-functions.js';
import { writeGroupAddresses } from './knxproj-write-ga.js';
import { randomKey, rewriteProjectId } from './knxproj-write-helpers.js';
import { verifySharedValues } from './knxproj-write-shared.js';
import { setOrdered } from './knxproj-write-maps.js';
import { cleanupRefs, writeProjectInformation } from './knxproj-write-project.js';
import { writeTopology } from './knxproj-write-topology.js';
import { applyAddinDataEdits } from './addin-data.js';
import { applyUserFileEdits } from './project-attachments.js';
import { textToRtf } from './rtf.js';
import { ETS6_SCHEMA } from './schema-caps.js';
import { sameXml } from './xml-write.js';

export { escapeAttr, escapeText, openTag, writeXml, isMixed, writeXmlFragment, SPLICE_SER, newSpliceStats, spliceTarget, isNormal, sameXml } from './xml-write.js';
export { hardwareRefs, chooseProductRef, withModuleInstance, serialBase64, randomKey, etsTime, writeComment, ETS_PROJECT_ID_RE, rewriteProjectId, activeWhenIds } from './knxproj-write-helpers.js';
export { ETS_USAGE, SPACE_USAGE_ID, etsUsage, usageStyle, CODEPAGE_OF, ATTR_ORDER, setOrdered } from './knxproj-write-maps.js';
export { baselineFromSnapshot } from './knxproj-baseline.js';

export function writeKnxprojXml({ project, states = new Map(), changedAt = new Map(), raw = null, baseline = null, model = () => null, productRefs = () => null, ids = {}, now = new Date().toISOString(), tool = {}, gaKey = randomKey, toolKey = randomKey, passwordHash = null, spaceUsages = null, schema = null, ets6Schema = ETS6_SCHEMA, t = (s) => s, userFiles = null, addinData = null, keepObjectPaths = false, minIds = null, keepProjectModified = false, dropDefaultValues = false, stats = null, linkHints = null, verify = false, instanceCache = null, valuesPath = 'overlay' } = {}) {
  const warnings = [];
  const warn = (code, text, params = null) => warnings.push({ code, text, params });
  const B = raw ? (baseline ?? emptyBaseline()) : emptyBaseline();

  const docs = openDocuments({ project, raw, ids, tool, schema, ets6Schema, now, stats });
  const { spliceFailures } = docs;
  const ctx = createWriteContext({ project, states, changedAt, raw, B, model, productRefs, now, gaKey, toolKey, passwordHash, spaceUsages, schema, ets6Schema, t, minIds, keepObjectPaths, dropDefaultValues, warn, linkHints, verify: !!(verify || raw?.verify), instanceCache, valuesPath, ...docs });
  const { prjDoc, instDoc, instFiles, prjEl, pi, inst, isNew, ownId, projectId, render, pristineOf, maxId, counts, schemaLabel, insertChild, detach, setReq, secureSkipped } = ctx;

  const ga = writeGroupAddresses(ctx);
  const topo = writeTopology(ctx);
  writeDevices(ctx, topo);
  const { fnOn } = writeBuildings(ctx);
  if (fnOn) writeTrades(ctx);
  cleanupRefs(ctx, ga.removedGaIds);
  verifySharedValues(ctx);
  const { piBefore, todosChanged, tagsChanged, certsChanged } = writeProjectInformation(ctx);
  if (ctx.puidNow() !== ctx.startPuid || isNew) setReq(pi, 'LastUsedPuid', ctx.puidNow());
  if (secureSkipped.size) warn('secureSchema', N_('KNX Secure gibt es im Schema {schema} nicht – Angaben zu Geräten nicht exportiert ({count}).'), { schema: schemaLabel, count: secureSkipped.size });
  if (ga.gaSecDropped) warn('groupSecuritySchema', N_('Die Sicherheit von Gruppenadressen gibt es im Schema {schema} nicht – nicht exportiert ({count}).'), { schema: schemaLabel, count: ga.gaSecDropped });

  if (ga.gaMissing && instFiles[0].text && !ga.rangesEl.children.length && !ga.gasEl.children.some((c) => c !== ga.rangesEl)) {
    detach(ga.gasEl);
    if (!sameXml(instDoc, pristineOf(instFiles[0].file, instFiles[0].text))) insertChild(inst, ga.gasEl);
  }
  const instChanged = !instFiles[0].text || !sameXml(instDoc, pristineOf(instFiles[0].file, instFiles[0].text));
  const piChanged = Object.keys(pi.attrs).length !== Object.keys(piBefore).length || Object.keys(pi.attrs).some((k) => pi.attrs[k] !== piBefore[k]) || todosChanged || tagsChanged || certsChanged;
  if ((instChanged || piChanged || isNew) && !(keepProjectModified && pi.attrs.LastModified)) (docs.piCreated ? setOrdered : setReq)(pi, 'LastModified', now);
  if (userFiles) applyUserFileEdits(prjEl, userFiles);
  if (addinData) applyAddinDataEdits(prjEl, addinData);
  const prjChanged = !raw?.projectXml || !sameXml(prjDoc, pristineOf('project.xml', raw.projectXml));
  const files = [
    { name: instFiles[0].file, ...(instChanged ? render(instFiles[0].file, instDoc) : { text: instFiles[0].text }), changed: instChanged },
    { name: 'project.xml', ...(prjChanged ? render('project.xml', prjDoc) : { text: raw.projectXml }), changed: prjChanged },
    ...instFiles.slice(1).map((f) => ({ name: f.file, text: f.text, changed: false })),
  ];
  if (!isNew && ownId && ownId !== projectId) {
    for (const f of files) {
      const text = rewriteProjectId(f.text, projectId, ownId);
      if (text !== f.text) { f.text = text; f.changed = true; delete f.splice; }
    }
    return { projectId: ownId, files, report: { warnings, spliceFailures }, counts, maxIds: { ...maxId } };
  }
  return { projectId, files, report: { warnings, spliceFailures }, counts, maxIds: { ...maxId } };
}

export { walkGroupAddresses };
export { textToRtf };
