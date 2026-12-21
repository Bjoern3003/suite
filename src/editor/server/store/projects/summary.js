
import fs from 'node:fs';
import path from 'node:path';
import { idsFromSeed, PROJECT_ID_SEED } from '../../../../shared/core/knxproj-share-write.js';
import { cleanTags, NAMESPACE_RE, namespaceOfSchema, validNamespace } from '../../../../shared/core/project-tags.js';
import { countsOfRow, projectCounts } from '../../../../shared/core/project-info.js';
import { DETAIL_KEYS } from './base.js';
import { validEtsSchema } from './checks.js';
import { late } from './ctx.js';
import { entriesBehind } from './product-raise.js';
import { writeAtomic, writeAtomicNoSync } from './io.js';

export function createSummary(ctx) {
  const { factsChecked } = ctx;
  const { dirOf, lockState, readIndexShared, readProjectShared } = late(ctx, 'dirOf', 'lockState', 'readIndexShared', 'readProjectShared');

  const nsMatches = (ns, schema) => Number(NAMESPACE_RE.exec(ns)?.[1]) === Number(schema);
  const consistentNamespace = (p) => {
    if (!validEtsSchema(p.etsSchema)) return validNamespace(p.namespace) ? p.namespace : undefined;
    return validNamespace(p.namespace) && nsMatches(p.namespace, p.etsSchema) ? p.namespace : namespaceOfSchema(p.etsSchema);
  };
  const nsFact = (p) => { const ns = consistentNamespace(p); return validNamespace(ns) ? { namespace: ns } : {}; };
  const effectiveEtsId = (p) => {
    for (const v of [p.etsProjectId, p.imported?.projectId]) if (typeof v === 'string' && v) return v.toUpperCase();
    return idsFromSeed(`${PROJECT_ID_SEED}${p.id}`).projectId.toUpperCase();
  };
  const etsIdFact = (p) => ({ etsProjectId: effectiveEtsId(p) });
  const tagFacts = (p) => { const tags = cleanTags(p.tags); return tags.length ? { tags } : {}; };
  const behindFact = (p) => {
    let behind = p.productsBehind;
    if (behind === undefined && Array.isArray(p.devices) && Number.isInteger(p.etsSchema)) { try { behind = entriesBehind(readIndexShared(p.id), p.etsSchema); } catch { } }
    return behind ? { productsBehind: true } : {};
  };
  const listFacts = (p) => ({ id: p.id, name: p.name, ...(p.projectNumber ? { projectNumber: p.projectNumber } : {}), ...(p.created ? { created: p.created } : {}),
    ...(p.projectStart ? { projectStart: p.projectStart } : {}), ...(p.etsSchema ? { etsSchema: p.etsSchema } : {}), ...(p.archived ? { archived: true } : {}), modified: p.modified ?? '', devices: Array.isArray(p.devices) ? p.devices.length : (p.devices ?? 0),
    ...tagFacts(p), ...nsFact(p), ...etsIdFact(p), ...behindFact(p) });
  const factsOf = (p, sealed) => (sealed ? listFacts(p) : plainFacts(p));
  const writeSummary = (dir, p, sealed = true) => writeAtomic(path.join(dir, 'summary.json'), JSON.stringify(factsOf(p, sealed), null, 2));
  const writeSummaryFast = (dir, p, sealed = true) => writeAtomicNoSync(path.join(dir, 'summary.json'), JSON.stringify(factsOf(p, sealed), null, 2));
  function topUpSummary(prj, p, sealed) {
    if (factsChecked.has(prj)) return;
    const file = path.join(dirOf(prj), 'summary.json');
    const text = JSON.stringify(factsOf({ ...p, id: prj }, sealed), null, 2);
    let have = null;
    try { have = fs.readFileSync(file, 'utf8'); } catch { }
    if (have !== text) {
      try { writeAtomic(file, text); } catch { return; }
    }
    factsChecked.add(prj);
  }
  function refreshSummary(prj) {
    try {
      const p = readProjectShared(prj);
      writeSummary(dirOf(prj), p, !!lockState(prj).encrypted);
      factsChecked.add(prj);
    } catch { }
  }
  const summary = (p) => ({ id: p.id, name: p.name, description: p.description ?? '', ...(p.charset ? { charset: p.charset } : {}), ...(p.created ? { created: p.created } : {}), ...(p.projectStart ? { projectStart: p.projectStart } : {}), ...(p.etsSchema ? { etsSchema: p.etsSchema } : {}),
    ...Object.fromEntries(DETAIL_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]])), ...(p.archived ? { archived: true } : {}), modified: p.modified, devices: Array.isArray(p.devices) ? p.devices.length : (p.devices ?? 0) });
  const countsFact = (p) => { const c = Array.isArray(p.devices) ? projectCounts(p) : countsOfRow(p); return c ? { counts: c } : {}; };
  const plainFacts = (p) => ({ ...summary(p), ...tagFacts(p), ...nsFact(p), ...etsIdFact(p), ...countsFact(p), ...behindFact(p) });

  return { writeSummaryFast, listFacts, nsMatches, plainFacts, refreshSummary, topUpSummary, writeSummary };
}
