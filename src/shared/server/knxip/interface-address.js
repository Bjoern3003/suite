import { OBJECT_TYPE, PID } from '../../core/knxip-mgmt.js';
import { iaText, FAMILY } from '../../core/knxip.js';
import { parseAddress } from '../../core/line-scan.js';
import { format, N_ } from '../../core/i18n.js';
import { MgmtError } from './interface-mgmt.js';

export const NONE = 0xffff;
const IP_OBJECT = OBJECT_TYPE.KNXNETIP_PARAMETER;
export const CHUNK = 15;
export const READ_MGMT_TIMING = Object.freeze({ connectMs: 3000, ackMs: 3000, ackRepeats: 1, replyMs: 3000 });

export class InterfaceAddressError extends Error {
  constructor(status, code, text, params = {}, extra = {}) {
    super(format(text, params) + (extra?.writtenText ? ` ${format(N_('Schon geändert: {done}.'), { done: extra.writtenText })}` : ''));
    this.name = 'InterfaceAddressError';
    this.status = status;
    this.code = code;
    this.text = text;
    this.params = params;
    this.extra = { code, ...extra };
  }

  translate(t) {
    const base = t(this.text, this.params);
    const done = this.extra?.writtenText;
    return done ? `${base} ${t(N_('Schon geändert: {done}.'), { done })}` : base;
  }
}
const err = (status, code, text, params, extra) => new InterfaceAddressError(status, code, text, params, extra);

const words = (b) => { const out = []; for (let i = 0; i + 1 < b.length; i += 2) out.push((b[i] << 8) | b[i + 1]); return out; };

export async function readAddressList(session, chunk = CHUNK) {
  const head = await session.read({ objectType: IP_OBJECT, pid: PID.ADDITIONAL_INDIVIDUAL_ADDRESSES, start: 0, count: 1 });
  if (head.error === 0x07) return { missing: true };
  if (head.error !== undefined || head.data.length < 2) return null;
  const n = (head.data[0] << 8) | head.data[1];
  const list = [];
  for (let start = 1; start <= n;) {
    const count = Math.min(chunk, n - start + 1);
    const r = await session.read({ objectType: IP_OBJECT, pid: PID.ADDITIONAL_INDIVIDUAL_ADDRESSES, start, count });
    if (r.error === undefined && r.data.length >= count * 2) { list.push(...words(r.data).slice(0, count)); start += count; continue; }
    if (count === 1) return null;
    for (let i = 0; i < count; i++) {
      const one = await session.read({ objectType: IP_OBJECT, pid: PID.ADDITIONAL_INDIVIDUAL_ADDRESSES, start: start + i, count: 1 });
      if (one.error !== undefined || one.data.length < 2) return null;
      list.push(words(one.data)[0]);
    }
    start += count;
  }
  return { list };
}
export async function readAddresses(session, chunk = CHUNK) {
  const r = await readAddressList(session, chunk);
  return r?.list ?? null;
}
export async function readOwnIa(session) {
  const r = await session.read({ objectType: IP_OBJECT, pid: PID.KNX_INDIVIDUAL_ADDRESS, start: 1, count: 1 });
  return r.error === undefined && r.data.length >= 2 ? (r.data[0] << 8) | r.data[1] : null;
}

const mgmtFailure = (e) => {
  if (e?.name === 'AbortError') return e;
  if (e instanceof MgmtError) {
    if (e.code === 'noReply') return err(504, 'noReply', N_('Die Schnittstelle antwortet nicht auf die Verwaltungsverbindung.'));
    if (e.code === 'busy') return err(409, 'mgmtBusy', N_('Die Schnittstelle hat keine freie Verwaltungsverbindung.'));
    if (e.code === 'refused') return err(409, 'mgmtRefused', N_('Die Schnittstelle lehnt die Verwaltungsverbindung ab.'));
    if (e.code === 'secureNoAccess') return err(409, 'secureNoAccess', N_('Diese Schnittstelle ist gesichert. Zum Ändern wird das Projekt oder der Schlüsselbund mit ihrem Passwort gebraucht.'));
    if (e.code === 'secureLogin') return err(409, 'secureLogin', N_('Anmeldung an der gesicherten Schnittstelle fehlgeschlagen – das hinterlegte Passwort für die Verwaltung stimmt nicht.'));
    if (e.code === 'secureServer') return err(409, 'secureServer', N_('Die gesicherte Schnittstelle weist sich nicht mit dem hinterlegten Authentifizierungscode aus.'));
    if (e.code === 'secureSession') return err(409, 'secureNoManagement', N_('Der hinterlegte Zugang darf die Schnittstelle nicht verwalten (es ist nur ein Tunnel-Zugang bekannt, nötig ist der Benutzer „Verwaltung“).'));
    if (e.code === 'closed') return err(502, 'closed', N_('Die Schnittstelle hat die Verwaltungsverbindung beendet.'));
  }
  return err(502, 'mgmtError', N_('Die Verwaltungsverbindung zur Schnittstelle ist fehlgeschlagen.'));
};
export const asAddressError = (e) => (e instanceof InterfaceAddressError ? e : mgmtFailure(e));

async function withSession(openMgmt, fn) {
  let session;
  try { session = await openMgmt(); } catch (e) { throw asAddressError(e); }
  try { return await fn(session); } catch (e) { throw asAddressError(e); } finally { await session.close().catch(() => {}); }
}

export function readTunnelState({ openMgmt, chunk = CHUNK }) {
  return withSession(openMgmt, async (session) => {
    const r = await readAddressList(session, chunk);
    if (!r) throw err(502, 'unreadable', N_('Die Adressen der Schnittstelle sind nicht lesbar.'));
    const own = await readOwnIa(session);
    if (own === null) throw err(502, 'unreadable', N_('Die Adressen der Schnittstelle sind nicht lesbar.'));
    return { own: own === NONE ? null : own, slots: (r.list ?? []).map((v, i) => ({ index: i + 1, address: v === NONE ? null : v })) };
  });
}

export function writeTunnelState({ openMgmt }, changes) {
  return withSession(openMgmt, async (session) => {
    const written = [];
    const put = async (pid, start, ia, what) => {
      let r;
      try { r = await session.write({ objectType: IP_OBJECT, pid, start, count: 1, data: [ia >> 8, ia & 0xff] }); } catch (e) {
        if (e?.name === 'AbortError') throw e;
        const a = asAddressError(e);
        a.extra = { ...a.extra, written: [...written], failed: what };
        throw a;
      }
      if (r.error !== undefined) throw err(409, 'writeRefused', N_('Die Schnittstelle hat das Schreiben abgelehnt (Fehlercode {code}).'), { code: `0x${r.error.toString(16).padStart(2, '0')}` }, { written: [...written], failed: what });
      written.push(what);
    };
    for (const c of changes) {
      if (c.field === 'slot') await put(PID.ADDITIONAL_INDIVIDUAL_ADDRESSES, c.index, c.to, { field: 'slot', index: c.index });
      else await put(PID.KNX_INDIVIDUAL_ADDRESS, 1, c.to, { field: 'own' });
    }
  });
}

export function addressOf(text, field) {
  const ia = typeof text === 'string' ? parseAddress(text.trim()) : null;
  if (ia === null || ia === NONE) throw err(400, 'invalid', N_('Ungültige Adresse „{address}“.'), { address: String(text ?? ''), field }, { field });
  if ((ia & 0xff) === 0) throw err(400, 'deviceZero', N_('Der Geräteteil einer Adresse der Schnittstelle darf nicht 0 sein ({address}).'), { address: iaText(ia), field }, { field });
  return ia;
}
const sameText = (a, b) => (a ?? null) === (b ?? null);
const stateText = (s) => ({ own: s.own === null ? null : iaText(s.own), slots: s.slots.map((x) => ({ index: x.index, address: x.address === null ? null : iaText(x.address) })) });

export function viewOf(state) { return stateText(state); }

export function planChange(current, request) {
  const old = request?.old ?? {};
  const cur = stateText(current);
  const changes = [];
  const oldSlot = (i) => (Array.isArray(old.slots) ? old.slots.find((x) => x?.index === i) : undefined);
  const stale = [];
  if (request?.own !== undefined) {
    const to = addressOf(request.own, 'own');
    if (to !== current.own) {
      if (!('own' in old)) throw err(400, 'oldMissing', N_('Der beim Lesen gesehene Wert fehlt ({field}).'), { field: 'own' }, { field: 'own' });
      if (!sameText(old.own, cur.own)) stale.push('own');
      changes.push({ field: 'own', from: current.own, to });
    }
  }
  for (const s of Array.isArray(request?.slots) ? request.slots : []) {
    const slot = current.slots.find((x) => x.index === s?.index);
    if (!slot) throw err(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field: 'slots' }, { field: 'slots' });
    const to = addressOf(s.address, `slot ${s.index}`);
    if (to === slot.address) continue;
    const o = oldSlot(s.index);
    if (o === undefined) throw err(400, 'oldMissing', N_('Der beim Lesen gesehene Wert fehlt ({field}).'), { field: `slot ${s.index}` }, { field: `slot ${s.index}` });
    if (!sameText(o.address, cur.slots.find((x) => x.index === s.index).address)) stale.push(`slot ${s.index}`);
    changes.push({ field: 'slot', index: s.index, from: slot.address, to });
  }
  if (stale.length) throw err(409, 'changed', N_('Die Adressen der Schnittstelle haben sich seit dem Lesen geändert – bitte neu lesen.'), {}, { current: cur });
  const next = { own: current.own, slots: current.slots.map((x) => ({ ...x })) };
  for (const c of changes) { if (c.field === 'own') next.own = c.to; else next.slots.find((x) => x.index === c.index).address = c.to; }
  const all = [...(next.own === null ? [] : [{ field: 'own', a: next.own }]), ...next.slots.filter((x) => x.address !== null).map((x) => ({ field: 'slot', index: x.index, a: x.address }))];
  for (const c of changes) {
    const same = all.filter((x) => x.a === c.to);
    if (same.length > 1) throw err(409, 'duplicate', N_('Die Adresse {address} kommt in der Schnittstelle schon vor.'), { address: iaText(c.to) }, { address: iaText(c.to) });
  }
  const { ordered, cyclic } = orderChanges([...changes.filter((c) => c.field === 'slot'), ...changes.filter((c) => c.field === 'own')]);
  return { changes: ordered, next, cyclic };
}

export function orderChanges(changes) {
  const pending = [...changes];
  const ordered = [];
  while (pending.length) {
    const i = pending.findIndex((c) => !pending.some((o) => o !== c && o.from === c.to));
    if (i < 0) break;
    ordered.push(...pending.splice(i, 1));
  }
  return { ordered: [...ordered, ...pending], cyclic: pending };
}

export async function changeAddresses({ read, write, check = null, request, force = false }) {
  const current = await read();
  const { changes, cyclic } = planChange(current, request);
  const asText = (c) => ({ field: c.field, ...(c.index !== undefined && { index: c.index }), from: c.from === null ? null : iaText(c.from), to: iaText(c.to) });
  if (!changes.length) return { changed: [], state: viewOf(current), check: 'skipped', raw: current };
  let busCheck = 'unavailable';
  if (check) {
    let r = null;
    const mine = new Set([current.own, ...current.slots.map((x) => x.address)]);
    const foreign = changes.map((c) => c.to).filter((x) => !mine.has(x));
    try { r = { ...(foreign.length ? await check(foreign) : {}), ...Object.fromEntries(changes.filter((c) => mine.has(c.to)).map((c) => [c.to, false])) }; } catch (e) { if (e?.name === 'AbortError') throw e; r = null; }
    if (r) {
      const used = changes.map((c) => c.to).filter((a) => r[a] === true);
      if (used.length && !force) throw err(409, 'addressInUse', N_('Die Adresse {address} ist am Bus schon belegt.'), { address: iaText(used[0]) }, { address: iaText(used[0]), addresses: used.map(iaText) });
      busCheck = used.length ? 'forced' : changes.every((c) => r[c.to] === false) ? 'free' : 'unavailable';
    }
  }
  const asTextState = (st) => [st.own === null ? null : `${iaText(st.own)}`, ...st.slots.map((x) => (x.address === null ? '–' : iaText(x.address)))].filter((x) => x !== null).join(', ');
  try { await write(changes, current); } catch (e) {
    if (e?.name === 'AbortError' || !(e instanceof InterfaceAddressError) || !(e.extra?.written?.length)) throw e;
    let seen = null;
    try { seen = await read(); } catch { seen = null; }
    const isNow = (c) => (seen ? (c.field === 'own' ? seen.own : seen.slots.find((x) => x.index === c.index)?.address) === c.to : e.extra.written.some((w) => w.field === c.field && w.index === c.index));
    const done = changes.filter(isNow).map(asText);
    e.extra = { ...e.extra, changed: done, ...(seen && { state: viewOf(seen) }), writtenText: done.map((c) => `${c.from ?? '–'} → ${c.to}`).join(', ') };
    e.message = `${e.message} ${format(N_('Schon geändert: {done}.'), { done: e.extra.writtenText })}`;
    throw e;
  }
  const after = await read();
  const bad = changes.filter((c) => (c.field === 'own' ? after.own : after.slots.find((x) => x.index === c.index)?.address) !== c.to);
  if (bad.length) {
    const done = changes.filter((c) => !bad.includes(c)).map(asText);
    throw err(502, 'verify', N_('Die Schnittstelle zeigt nach dem Schreiben nicht die neue Adresse; gelesen wurde: {state}.'),
      { state: asTextState(after) }, { state: viewOf(after), changed: done });
  }
  return { changed: changes.map(asText), state: viewOf(after), check: busCheck, raw: after, ...(cyclic.length && { cycle: true }) };
}

export function tunnelFromResult(result, key) {
  const m = /^tunnel:([\d.]+):(\d+)$/.exec(String(key ?? ''));
  if (!m) return null;
  const dev = (result?.devices ?? []).find((d) => d.control?.ip === m[1] && d.control?.port === Number(m[2]));
  const secured = (dev?.secured ?? []).some((f) => (f.id === FAMILY.TUNNELLING || f.id === FAMILY.DEVICE_MGMT) && f.version > 0);
  return {
    key, ip: m[1], port: Number(m[2]), name: dev?.connection?.name || dev?.name || m[1], serial: dev?.serial ?? null, nat: !!dev?.connection?.nat, protocol: dev?.connection?.protocol ?? null,
    local: (dev?.found ?? []).find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)) ?? null, secured, securedMgmt: (dev?.secured ?? []).some((f) => f.id === FAMILY.DEVICE_MGMT && f.version > 0), found: !!dev,
    hostIa: typeof dev?.individualAddress === 'string' ? dev.individualAddress : null,
    searchSlots: (dev?.tunnelling?.slots ?? []).map((s, i) => ({ index: i + 1, address: s.individualAddress })),
  };
}
