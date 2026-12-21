
const lineKeyOf = (address) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(address ?? ''));
  return m ? { line: `${+m[1]}.${+m[2]}`, area: +m[1], l: +m[2], t: +m[3] } : null;
};
export const lineOfAddress = (address) => lineKeyOf(address)?.line ?? null;
export const placeOf = (device) => {
  const line = lineOfAddress(device?.address);
  if (!line) return null;
  return Number.isInteger(device?.segment) && device.segment >= 1 ? `${line}/${device.segment}` : line;
};

export function createDomains(devices, isIp = () => false) {
  const parent = new Map();
  const find = (k) => { if (!parent.has(k)) parent.set(k, k); let r = k; while (parent.get(r) !== r) r = parent.get(r); parent.set(k, r); return r; };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const couplerAt = (address) => devices.find((d) => d.address === address) ?? null;
  const joined = (line, couplerAddress) => {
    const c = couplerAt(couplerAddress);
    return c ? !(c.secure && c.proxy) : isIp(line);
  };
  const link = (line) => {
    const k = lineKeyOf(`${line}.0`);
    if (!k) return;
    if (k.l !== 0) { if (joined(line, `${k.area}.${k.l}.0`)) union(line, `${k.area}.0`); }
    else if (k.area !== 0) { if (joined(line, `${k.area}.0.0`)) union(line, '0.0'); }
  };
  const segmentJoined = (place) => !devices.some((d) => d.proxy && d.secure && d.segment >= 1 && placeOf(d) === place && !/\.0$/.test(d.address ?? ''));
  const known = new Set();
  const touch = (place) => {
    const [line, segment] = String(place).split('/');
    if (segment !== undefined && !known.has(place)) { known.add(place); find(place); if (segmentJoined(place)) union(place, line); }
    const k = lineKeyOf(`${line}.0`);
    if (!k) return;
    for (const l of [line, `${k.area}.0`, '0.0']) if (!known.has(l)) { known.add(l); find(l); link(l); }
  };
  return {
    domainOf: (place) => { touch(place); return find(place); },
    sameDomain: (a, b) => { touch(a); touch(b); return find(a) === find(b); },
  };
}

export function gaStateAfter(ga, devices, domains) {
  if (ga.security === 'on') return 'secure';
  if (ga.security === 'off') return 'plain';
  const byDomain = new Map();
  for (const id of ga.devices ?? []) {
    const d = devices.find((x) => x.id === id);
    const line = placeOf(d);
    if (!d || !line) continue;
    const dom = domains.domainOf(line);
    byDomain.set(dom, byDomain.get(dom) === true || !d.secure);
  }
  if (!byDomain.size) return 'none';
  const flags = [...byDomain.values()];
  if (flags.every(Boolean)) return 'plain';
  return flags.some(Boolean) ? 'mixed' : 'secure';
}

export function gaSecureIn(ga, line, devices, domains) {
  if (ga.security === 'on') return true;
  if (ga.security === 'off') return false;
  const here = (ga.devices ?? []).map((id) => devices.find((x) => x.id === id)).filter((d) => d && placeOf(d) && domains.sameDomain(line, placeOf(d)));
  return here.length > 0 && here.every((d) => d.secure);
}

export function gaSecureOrNull(ga, line, devices, domains) {
  if (ga.security === 'on') return true;
  if (ga.security === 'off') return false;
  const here = (ga.devices ?? []).map((id) => devices.find((x) => x.id === id)).filter((d) => d && placeOf(d) && domains.sameDomain(line, placeOf(d)));
  return here.length === 0 ? null : here.every((d) => d.secure);
}

export function plainAfterDeactivation({ deviceId, devices, gas, isIp }) {
  const after = devices.map((d) => (d.id === deviceId ? { ...d, secure: false } : d));
  const domains = createDomains(after, isIp);
  const mine = gas.filter((g) => (g.devices ?? []).includes(deviceId));
  return mine.filter((g) => g.keyed && gaStateAfter(g, after, domains) === 'plain').map((g) => g.id);
}

export function proxyEdges(devices) {
  const out = [];
  for (const d of devices ?? []) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(d.address ?? '');
    if (!m || !d.proxy || !d.secure) continue;
    const [, a, l, t] = m;
    if (t !== '0') { if (Number.isInteger(d.segment) && d.segment >= 1) out.push({ id: d.id, address: d.address, a: `${a}.${l}/${d.segment}`, b: `${a}.${l}` }); }
    else if (l !== '0') out.push({ id: d.id, address: d.address, a: `${a}.${l}`, b: `${a}.0` });
    else if (a !== '0') out.push({ id: d.id, address: d.address, a: `${a}.0`, b: '0.0' });
  }
  return out;
}

export function proxySendersOf({ ga, place, devices, domains, sendIds }) {
  if (!place || ga.security === 'off' || gaSecureOrNull(ga, place, devices, domains) !== true) return [];
  const edges = proxyEdges(devices);
  if (!edges.length) return [];
  const rep = new Map([[domains.domainOf(place), place]]);
  for (const e of edges) { rep.set(domains.domainOf(e.a), rep.get(domains.domainOf(e.a)) ?? e.a); rep.set(domains.domainOf(e.b), rep.get(domains.domainOf(e.b)) ?? e.b); }
  const extent = new Set([domains.domainOf(place)]);
  const border = new Map();
  for (let again = true; again;) {
    again = false;
    for (const e of edges) {
      const da = domains.domainOf(e.a); const db = domains.domainOf(e.b);
      if (extent.has(da) === extent.has(db)) continue;
      const other = extent.has(da) ? db : da;
      const secure = gaSecureOrNull(ga, rep.get(other), devices, domains);
      if (secure === true) { extent.add(other); again = true; } else if (secure === false) border.set(e.id, e);
    }
  }
  const edge = [...border.values()].filter((e) => extent.has(domains.domainOf(e.a)) !== extent.has(domains.domainOf(e.b)));
  if (!edge.length) return [];
  const outside = (sendIds ?? []).some((id) => { const d = devices.find((x) => x.id === id); const pl = d ? placeOf(d) : null; return pl && !extent.has(domains.domainOf(pl)); });
  return outside ? edge.map(({ id, address }) => ({ id, address })) : [];
}
