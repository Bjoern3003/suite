import { CHANNEL_SUFFIXES, ENUM_SUFFIXES, channelsFrom, buildGraph } from '../core/graph.js';

const NAME_RE = /^LOG_f(\d+)(.+)$/;

export async function loadLogic(context) {
  const first = await context.params.list({ pattern: 'LOG_f*Logic' });
  const logic = first.filter((p) => /^LOG_f\d+Logic$/.test(p.name));
  if (!logic.length) return null;
  const values = new Map();
  const fnTexts = new Map();
  for (const p of logic) {
    if (p.active) values.set(p.name, p.value);
    for (const e of p.type?.enum ?? []) fnTexts.set(e.value, e.text);
  }
  const used = new Set(logic.filter((p) => p.active && p.value !== '0').map((p) => Number(NAME_RE.exec(p.name)[1])));
  const stepFns = new Map();
  const wanted = CHANNEL_SUFFIXES.filter((sfx) => sfx !== 'Logic');
  for (let i = 0; i < wanted.length; i += 8) {
    const part = wanted.slice(i, i + 8);
    const results = await Promise.all(part.map((sfx) => context.params.list({ pattern: `LOG_f*${sfx}` })));
    part.forEach((sfx, k) => {
      for (const p of results[k]) {
        const m = NAME_RE.exec(p.name);
        if (!m || m[2] !== sfx || !used.has(Number(m[1])) || !p.active) continue;
        values.set(p.name, p.value);
        if (ENUM_SUFFIXES.includes(sfx)) for (const e of p.type?.enum ?? []) if (!stepFns.has(String(e.value))) stepFns.set(String(e.value), e.text);
      }
    });
  }
  const kos = await context.device.comObjects();
  const channels = channelsFrom(values, kos, fnTexts);
  return { graph: buildGraph(channels, kos), channels, count: logic.length, stepFns };
}
