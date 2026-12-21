
const norm = (m) => { const u = String(m ?? '').toUpperCase(); return u === 'PL' || u === 'PL110' ? 'PL' : u === 'RF' || u === 'IP' ? u : 'TP'; };

function targetMedium({ domain, domain2 }, local, couplers) {
  const d1 = norm(domain);
  if (domain2 === null || domain2 === undefined) return d1;
  const d2 = norm(domain2);
  if (d2 === local) return d2;
  if (d1 === 'TP' && d2 === 'IP' && couplers.some((c) => norm(c.primary) === 'IP' && c.enableForSystemBroadcast === true)) return 'IP';
  return d1;
}

export function systemBroadcastNeeded({ productSupports = false, target = {}, local = {}, couplers = [] } = {}) {
  const supports = productSupports === true;
  const localMedium = norm(local?.medium);
  const list = Array.isArray(couplers) ? couplers : [];
  const t = targetMedium(target ?? {}, localMedium, list);
  const systemBroadcast = t === 'PL' || t === 'RF' ? true : t === 'IP' ? supports : false;
  let localSystemBroadcast = false;
  if (systemBroadcast && localMedium !== 'TP' && localMedium === t) {
    if (localMedium === 'IP') localSystemBroadcast = supports;
    else if (localMedium === 'PL') localSystemBroadcast = true;
    else localSystemBroadcast = !list.some((c) => norm(c.secondary) === 'RF' && c.enableForSystemBroadcast === true);
  }
  return { systemBroadcast, localSystemBroadcast };
}

export function systemBroadcastForDevice({ address, topology, model, ipSecurity = false, local = null, couplers = [] } = {}) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(address ?? ''));
  let medium = null;
  if (m && Array.isArray(topology?.areas)) {
    const area = topology.areas.find((a) => a.address === Number(m[1]));
    const line = Number(m[2]) === 0 ? area : area?.lines?.find((l) => l.address === Number(m[2]));
    medium = line?.medium ?? null;
  }
  return systemBroadcastNeeded({ productSupports: productSupportsIpSystemBroadcast(model, { ipSecurity }), target: { domain: medium }, local: { medium: local?.medium ?? 'IP' }, couplers });
}

export function productSupportsIpSystemBroadcast(model, { ipSecurity = false } = {}) {
  return /^(1|true)$/i.test(String(model?.options?.SupportsIpSystemBroadcast ?? '')) || ipSecurity === true;
}
