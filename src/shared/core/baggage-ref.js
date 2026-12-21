
const manufacturerOf = (id) => /^(M-[0-9A-Fa-f]{4})/.exec(String(id ?? ''))?.[1] ?? '';

export function refIndexOf(baggages) {
  const refs = new Map();
  for (const b of baggages) {
    if (!b.id || !b.name) continue;
    refs.set(`${manufacturerOf(b.id)}|${b.targetPath ? `${b.targetPath}\\${b.name}` : b.name}`, b.id);
  }
  return refs;
}

export function resolveBaggageRef(value, appId, hasId, refs) {
  if (!value) return undefined;
  if (hasId(value)) return value;
  return refs.get(`${manufacturerOf(appId)}|${value}`);
}
