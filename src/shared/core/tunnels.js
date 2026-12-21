import { storedComment, commentValue, isRtf, commentPlain } from './rtf.js';
import { N_, format } from './i18n.js';
import { deviceLabel, deviceAddressText } from './device-label.js';
import { lineOf, addressOwner, usedAddresses, isReservedAddress } from './topology.js';
import { checkTunnelPassword } from './tunnel-security.js';
import { etsCaps } from './schema-caps.js';

export const TUNNEL_ADDRESS_MIN = 1;
export const TUNNEL_ADDRESS_MAX = 255;
export const TUNNEL_COMMENT_SIZE = 16;

const num = (v) => (/^\d{1,3}$/.test(String(v ?? '')) && +v >= TUNNEL_ADDRESS_MIN && +v <= TUNNEL_ADDRESS_MAX ? +v : null);

export function tunnelsOfAttrs(list) {
  return (list ?? []).map((a) => {
    const t = {};
    const address = num(a?.Address);
    if (address !== null) t.address = address;
    if (a?.Name) t.name = String(a.Name);
    if (a?.Description) t.description = String(a.Description);
    const comment = storedComment(a?.Comment);
    if (comment !== undefined) t.comment = comment;
    return t;
  });
}

export const tunnelIsHost = (slot) => slot?.host === true;
export const realSlotCount = (tunnels) => (tunnels ?? []).filter((x) => !tunnelIsHost(x)).length;

export const tunnelHasBus = (slot) => slot?.bus !== undefined;

export function tunnelDefaultName(slot, index, tr = format) {
  if (tunnelIsHost(slot)) {
    return tr(slot.busType === 'USB' ? N_('USB-Schnittstelle') : slot.busType === 'Routing' ? N_('Routing-Schnittstelle')
      : slot.busType === 'Internal' ? N_('Interne Schnittstelle') : slot.busType === 'Tunneling' ? N_('Tunnel (Geräteadresse)') : N_('Busschnittstelle'));
  }
  return tunnelHasBus(slot) ? tr(N_('Tunnel {n}'), { n: index + 1 }) : tr(N_('Zusätzliche physikalische Adresse'));
}

export const tunnelName = (slot, index, tr = format) => slot?.name || tunnelDefaultName(slot, index, tr);

export function busInterfacesOfRefs(busInterfaces) {
  const out = [];
  for (const b of busInterfaces ?? []) {
    const ref = String(b?.RefId ?? b?.refId ?? '');
    const m = /_BI-(\d+)$/.exec(ref);
    if (m && +m[1] >= 1) out.push({ id: ref, addressIndex: +m[1], accessType: '' });
  }
  return out;
}

export function tunnelOfBus(addr, bi, app) {
  const t = tunnelsOfAttrs([{ Address: addr?.Address, Name: bi?.Name, Description: bi?.Description, Comment: bi?.Comment }])[0];
  t.bus = String(app?.id ?? bi?.RefId ?? '');
  if (app?.accessType) t.busType = app.accessType;
  if (bi?.Password) t.hasPassword = true;
  if (bi?.gas?.length) t.gas = [...bi.gas];
  if (/^(0|false)$/i.test(bi?.IsSecureEnabled ?? '')) t.secureGroups = false;
  return t;
}

export function linkBusInterfaces(tunnels, busInterfaces, appInterfaces) {
  const byRef = new Map((busInterfaces ?? []).map((b) => [b.RefId, b]));
  const real = realSlotCount(tunnels);
  for (const app of appInterfaces ?? []) {
    const i = app.addressIndex - 1;
    if (i < 0 || i >= real || tunnels[i].bus !== undefined) continue;
    tunnels[i] = tunnelOfBus({ Address: tunnels[i].address }, byRef.get(app.id) ?? {}, app);
  }
  for (const app of appInterfaces ?? []) {
    if (app.addressIndex !== 0 || tunnels.some((x) => x.bus === app.id)) continue;
    const { address, ...slot } = tunnelOfBus({}, byRef.get(app.id) ?? {}, app);
    tunnels.push({ ...slot, host: true });
  }
  return tunnels;
}

export function busInterfacesOfText(text) {
  const block = /<BusInterfaces>([\s\S]*?)<\/BusInterfaces>/.exec(String(text ?? ''))?.[1] ?? '';
  const out = [];
  for (const m of block.matchAll(/<BusInterface\s[^>]*>/g)) {
    const at = (n) => new RegExp(`\\s${n}="([^"]*)"`).exec(m[0])?.[1];
    const id = at('Id');
    const addressIndex = /^\d+$/.test(at('AddressIndex') ?? '') ? Number(at('AddressIndex')) : null;
    if (id && addressIndex !== null) out.push({ id, addressIndex, accessType: at('AccessType') ?? '' });
  }
  return out;
}

export function slotCountOfText(text) {
  const tag = /<ApplicationProgram\s[^>]*>/.exec(String(text ?? ''))?.[0] ?? '';
  const v = /\sAdditionalAddressesCount\s*=\s*(["'])(\d{1,3})\1/.exec(tag)?.[2];
  return v !== undefined && +v <= TUNNEL_ADDRESS_MAX ? +v : null;
}

export function tunnelSlotCount(count, appInterfaces) {
  if (Number.isInteger(count) && count >= 0) return count;
  return Math.max(0, ...(appInterfaces ?? []).map((b) => b.addressIndex));
}

export function fillTunnelSlots(tunnels, count) {
  while (tunnels.length < (count ?? 0)) tunnels.push({});
  return tunnels;
}

export function newTunnelSlots(appInterfaces, count = null) {
  const slots = fillTunnelSlots([], tunnelSlotCount(count, appInterfaces));
  return linkBusInterfaces(slots, [], appInterfaces);
}

export function assignTunnelAddresses(devices, dv, schema) {
  const line = lineOf(dv?.address);
  const slots = tunnelsOf(dv);
  if (!line || !slots.some((x) => !tunnelIsHost(x) && x.address === undefined)) return false;
  const own = Number(String(dv.address).split('.')[2]);
  const used = new Set(usedAddresses((devices ?? []).filter((x) => x.id !== dv.id), line).keys());
  used.add(own);
  for (const n of tunnelAddresses(slots)) used.add(n);
  const order = [];
  if (tunnelNumbersMandatory(schema)) {
    for (let n = own + 1; n <= TUNNEL_ADDRESS_MAX; n++) order.push(n);
    for (let n = TUNNEL_ADDRESS_MIN; n < own; n++) order.push(n);
  } else for (let n = TUNNEL_ADDRESS_MAX; n >= TUNNEL_ADDRESS_MIN; n--) order.push(n);
  const free = order.filter((n) => !used.has(n) && !isReservedAddress(`${line}.${n}`));
  let k = 0;
  const next = slots.map((x) => (tunnelIsHost(x) || x.address !== undefined || k >= free.length ? x : { ...x, address: free[k++] }));
  if (!k) return false;
  dv.tunnels = next;
  syncTunnelFields(dv);
  return true;
}

export function tunnelAddressText(dv, slot) {
  if (tunnelIsHost(slot) && dv.address) return deviceAddressText({ address: dv.address });
  const line = (dv.address ? lineOf(dv.address) : dv.parkedOn) || null;
  return Number.isInteger(slot?.address) && line ? deviceAddressText({ address: `${line}.${slot.address}` }) : deviceAddressText({ line });
}

export const tunnelAddresses = (tunnels) => (tunnels ?? []).map((t) => t.address).filter((n) => Number.isInteger(n));

export function extraAddressSummary(dv) {
  const line = dv?.address ? lineOf(dv.address) : null;
  if (!line) return null;
  const nums = [...new Set(tunnelsOf(dv).filter((x) => !tunnelIsHost(x)).map((x) => x.address).filter((n) => Number.isInteger(n)))].sort((a, b) => a - b);
  if (!nums.length) return null;
  const parts = [];
  for (let i = 0; i < nums.length;) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    parts.push(j > i ? `${line}.${nums[i]}–${line}.${nums[j]}` : `${line}.${nums[i]}`);
    i = j + 1;
  }
  return { count: nums.length, text: parts.join(', ') };
}

export function tunnelsOf(dv) {
  if (Array.isArray(dv?.tunnels)) return dv.tunnels;
  const nums = dv?.additionalAddresses ?? [];
  const count = Math.max(dv?.additionalAddressCount ?? 0, nums.length);
  return Array.from({ length: count }, (_, i) => (i < nums.length ? { address: nums[i] } : {}));
}

export function syncTunnelFields(dv) {
  const nums = tunnelAddresses(dv.tunnels);
  if (nums.length) dv.additionalAddresses = nums; else delete dv.additionalAddresses;
  if (realSlotCount(dv.tunnels)) dv.additionalAddressCount = realSlotCount(dv.tunnels); else delete dv.additionalAddressCount;
  return dv;
}

export function retargetTunnels(dv, oldLine, newLine) {
  if ((oldLine ?? null) === (newLine ?? null)) return false;
  const had = tunnelAddresses(tunnelsOf(dv)).length > 0 || (dv.additionalAddresses ?? []).length > 0;
  if (!had) return false;
  dv.tunnels = tunnelsOf(dv).map((t) => { const { address, ...rest } = t; return rest; });
  syncTunnelFields(dv);
  return true;
}

export const tunnelNumbersMandatory = (schema) => schema !== undefined && schema !== null && !etsCaps(schema).tunnelAddressOptional;

export function moveTunnels(devices, moves, schema) {
  if (!tunnelNumbersMandatory(schema)) return { changed: moves.filter((m) => retargetTunnels(m.dv, m.oldLine, m.newLine)).map((m) => m.dv) };
  const clash = (m) => m.gainedAddress && tunnelsOf(m.dv).some((t, i) => t.address !== undefined && tunnelConflict(devices, m.dv, i, t.address));
  const todo = moves.filter((m) => ((m.oldLine ?? null) !== (m.newLine ?? null) || clash(m)) && m.dv.address && tunnelAddresses(tunnelsOf(m.dv)).length > 0);
  if (!todo.length) return { changed: [] };
  const saved = todo.map((m) => ({ dv: m.dv, tunnels: tunnelsOf(m.dv).map((t) => ({ ...t })), additionalAddresses: m.dv.additionalAddresses, count: m.dv.additionalAddressCount, hadTunnels: Array.isArray(m.dv.tunnels) }));
  const restore = () => {
    for (const s of saved) {
      if (s.hadTunnels) s.dv.tunnels = s.tunnels; else delete s.dv.tunnels;
      if (s.additionalAddresses) s.dv.additionalAddresses = s.additionalAddresses; else delete s.dv.additionalAddresses;
      if (s.count) s.dv.additionalAddressCount = s.count; else delete s.dv.additionalAddressCount;
    }
  };
  for (const s of saved) { s.dv.tunnels = s.tunnels.map((t) => { const { address, ...rest } = t; return rest; }); syncTunnelFields(s.dv); }
  const open = [];
  for (const s of saved) {
    for (let i = 0; i < s.tunnels.length; i++) {
      const n = s.tunnels[i].address;
      if (n === undefined) continue;
      if (tunnelConflict(devices, s.dv, i, n)) { open.push({ s, i }); continue; }
      s.dv.tunnels[i] = { ...s.dv.tunnels[i], address: n };
      syncTunnelFields(s.dv);
    }
  }
  for (const { s, i } of open) {
    const r = autoTunnelAddress(devices, s.dv);
    if (r.conflict) {
      restore();
      return r.conflict.kind === 'full'
        ? { error: { text: N_('Die Tunnel von Gerät „{name}“ finden auf der Linie {line} nicht genug freie Teilnehmernummern – im Schema {schema} braucht jeder Tunnel eine Nummer.'), params: { name: deviceLabel(s.dv), nameDeviceLabel: s.dv.id, line: r.conflict.params.line, schema: Number(schema) } } }
        : { error: { text: r.conflict.text, params: r.conflict.params } };
    }
    s.dv.tunnels[i] = { ...s.dv.tunnels[i], address: r.number };
    syncTunnelFields(s.dv);
  }
  return { changed: saved.map((s) => s.dv) };
}

export function tunnelConflict(devices, dv, index, n) {
  const line = lineOf(dv.address);
  if (!line) return { kind: 'noLine', text: N_('Das Gerät „{name}“ hat keine physikalische Adresse – ein Platz braucht die Linie des Geräts.'), params: { name: deviceLabel(dv), nameDeviceLabel: dv.id } };
  const address = `${line}.${n}`;
  if (address === dv.address) return { kind: 'self', device: dv.id, text: N_('Die physikalische Adresse {address} ist bereits die Adresse von Gerät „{name}“.'), params: { address, name: deviceLabel(dv), nameDeviceLabel: dv.id } };
  if (tunnelsOf(dv).some((x, k) => k !== index && x.address === n)) return { kind: 'tunnel', device: dv.id, text: N_('Die Adresse {address} ist bereits ein anderer Platz von Gerät „{name}“.'), params: { address, name: deviceLabel(dv), nameDeviceLabel: dv.id } };
  if (isReservedAddress(address)) return { kind: 'reserved', text: N_('Die physikalische Adresse {address} ist reserviert (der Editor nutzt sie für seine Routing-Verbindung).'), params: { address } };
  const other = addressOwner(devices, address, dv.id);
  if (!other) return null;
  const name = deviceLabel(other.device);
  return other.extra
    ? { kind: 'extra', device: other.device.id, text: N_('Die physikalische Adresse {address} ist bereits als Zusatzadresse von Gerät „{name}“ vergeben.'), params: { address, name, nameDeviceLabel: other.device.id } }
    : { kind: 'taken', device: other.device.id, text: N_('Die physikalische Adresse {address} ist bereits vergeben (Gerät „{name}“).'), params: { address, name, nameDeviceLabel: other.device.id } };
}

export function autoTunnelAddress(devices, dv) {
  const line = lineOf(dv.address);
  if (!line) return { conflict: tunnelConflict(devices, dv, 0, TUNNEL_ADDRESS_MIN) };
  const used = usedAddresses(devices, line);
  for (let n = TUNNEL_ADDRESS_MIN; n <= TUNNEL_ADDRESS_MAX; n++) if (!used.has(n) && !isReservedAddress(`${line}.${n}`)) return { number: n };
  return { conflict: { kind: 'full', text: N_('Auf der Linie {line} ist keine Teilnehmernummer mehr frei.'), params: { line } } };
}

export function checkTunnelPatch(body, { nameMax = 255, textMax = 10_000 } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: N_('Ungültige Angaben.') };
  const patch = {};
  for (const k of Object.keys(body)) if (!['address', 'name', 'description', 'comment', 'password', 'auto'].includes(k)) return { error: N_('Unbekanntes Feld „{field}“ eines Tunnels.'), params: { field: k } };
  if (body.auto !== undefined) {
    if (body.auto !== true || Object.keys(body).length !== 1) return { error: N_('Ungültige Angaben.') };
    return { patch: { auto: true } };
  }
  if (body.address !== undefined) {
    if (body.address === null || body.address === '') patch.address = null;
    else {
      const n = typeof body.address === 'number' ? body.address : /^\d{1,3}$/.test(String(body.address)) ? +body.address : NaN;
      if (!Number.isInteger(n) || n < TUNNEL_ADDRESS_MIN || n > TUNNEL_ADDRESS_MAX) return { error: N_('Ungültiger Teilnehmer (1 bis 255).') };
      patch.address = n;
    }
  }
  if (body.name !== undefined) {
    if (body.name !== null && typeof body.name !== 'string') return { error: N_('Name muss ein Text sein.') };
    const name = (body.name ?? '').trim();
    if (name.length > nameMax) return { error: N_('Name ist zu lang (höchstens {max} Zeichen).'), params: { max: nameMax } };
    patch.name = name;
  }
  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== 'string') return { error: N_('Beschreibung muss ein Text sein.') };
    const d = body.description ?? '';
    if (d.length > textMax) return { error: N_('Beschreibung ist zu lang (höchstens {max} Zeichen).'), params: { max: textMax } };
    patch.description = d;
  }
  if (body.comment !== undefined) {
    if (body.comment !== null && typeof body.comment !== 'string') return { error: N_('Kommentar muss ein Text sein.') };
    const c = body.comment ?? '';
    const plain = isRtf(c) ? commentPlain(c) : c;
    if (plain.length > textMax) return { error: N_('Kommentar ist zu lang (höchstens {max} Zeichen).'), params: { max: textMax } };
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(plain)) return { error: N_('Kommentar enthält ungültige Steuerzeichen.') };
    patch.comment = commentValue(c, { size: TUNNEL_COMMENT_SIZE });
  }
  if (body.password !== undefined) {
    const r = checkTunnelPassword(body.password);
    if (r.error) return { error: r.error, params: r.params };
    patch.password = body.password;
  }
  return { patch };
}

export function applyTunnelPatch(tunnel, patch) {
  const out = { ...tunnel };
  for (const k of ['name', 'description']) if (patch[k] !== undefined) { if (patch[k] === '') delete out[k]; else out[k] = patch[k]; }
  if (patch.comment !== undefined) out.comment = patch.comment;
  if (patch.address !== undefined && !tunnelIsHost(out)) { if (patch.address === null) delete out.address; else out.address = patch.address; }
  if (patch.password !== undefined) out.hasPassword = true;
  return out;
}
