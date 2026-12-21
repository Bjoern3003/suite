
import { writeKnxprojXml } from '../../../../shared/core/knxproj-write.js';
import { idsFromSeed, PROJECT_ID_SEED } from '../../../../shared/core/knxproj-share-write.js';
import { ETS6_SCHEMA } from '../../../../shared/core/schema-caps.js';

export function scaffoldXmlProject(p, { t = (s) => s } = {}) {
  const schema = Number(p.etsSchema) || ETS6_SCHEMA;
  const ids = idsFromSeed(`${PROJECT_ID_SEED}${p.id}`);
  const at = p.projectStart ?? p.created;
  const out = writeKnxprojXml({ project: { ...p, etsSchema: schema }, raw: null, ids, now: at, schema, ets6Schema: ETS6_SCHEMA, tool: { createdBy: 'OpenKNX Editor' }, t });
  const files = ['0.xml', 'project.xml'].map((name) => {
    const f = out.files.find((x) => x.name === name);
    if (!f) throw new Error(`Gerüst eines neuen Projekts: ${name} fehlt`);
    return { name, text: f.text };
  });
  return { files, projectId: out.projectId };
}
