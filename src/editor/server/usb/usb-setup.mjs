import { PROTOCOL, CEMI_ID } from '../../core/usb/hid-frame.js';
import { FEATURE_SERVICE, featureGet, parseFeature } from '../../core/usb/device-feature.js';
import { COMM_MODE, PROP, PROP_MISSING, buildPropWrite, parseLocalCon, mediumOf } from '../../core/usb/local-cemi.js';
import { buildPropRead } from '../../../shared/core/knxip-mgmt.js';
import { serialText } from '../../../shared/core/knxip.js';
import { hex } from '../../../shared/core/hex.js';
import { usbError } from './usb-error.mjs';

const DEFAULT_APDU = 15;
const MAX_APDU = 254;

export const knxMessage = (body) => ({ protocol: PROTOCOL.KNX, sub: CEMI_ID, body });
const knxBody = (message) => (message.protocol === PROTOCOL.KNX && message.sub === CEMI_ID ? message.body : null);
const word = (data) => (data?.length === 2 ? (data[0] << 8) | data[1] : null);

export const featureResponse = (id, size) => (message) => {
  const f = parseFeature(message);
  return f && f.service === FEATURE_SERVICE.RESPONSE && f.id === id && f.data.length >= size ? f.data : null;
};

async function optional({ link, onEvent }, what, request) {
  const answer = await request().catch(() => { if (link.ended) throw link.ended; return null; });
  if (answer === null) onEvent('not-readable', { what });
  return answer;
}

export const readFeature = (ctx, id, size) => optional(ctx, `feature ${hex(id, 2)}`, () => ctx.link.request(featureGet(id), featureResponse(id, size), { waits: [ctx.T.readMs] }));

const propRequest = ({ link }, write, [objectType, pid], body, options) => link.request(knxMessage(body), (message) => {
  const con = parseLocalCon(knxBody(message) ?? []);
  return con && con.write === write && con.objectType === objectType && con.instance === 1 && con.pid === pid ? con : null;
}, options);

async function readProp(ctx, prop) {
  const [objectType, pid] = prop;
  const con = await optional(ctx, `property ${objectType}/${pid}`, () => propRequest(ctx, false, prop, buildPropRead({ objectType, pid }), { waits: [ctx.T.readMs] }));
  return con && con.error === null ? con.data : null;
}

export async function readProperty(ctx, prop) {
  const [objectType, pid] = prop;
  const con = await propRequest(ctx, false, prop, buildPropRead({ objectType, pid }), { waits: [ctx.T.modeMs[0], ctx.T.modeMs[0]], gapMs: ctx.T.gapMs });
  if (!con) throw usbError('usbInit', `property ${objectType}/${pid}: no answer`);
  return con.error === null ? { data: con.data } : { error: con.error };
}
export async function writeProperty(ctx, prop, data) {
  const [objectType, pid] = prop;
  const con = await propRequest(ctx, true, prop, buildPropWrite({ objectType, pid, data }), { waits: [ctx.T.modeMs[0], ctx.T.modeMs[0]], gapMs: ctx.T.gapMs });
  if (!con) throw usbError('usbInit', `property ${objectType}/${pid}: no answer`);
  return con.error === null ? { ok: true } : { error: con.error };
}

export async function setCemiMode(ctx) {
  const { busmon, T, onEvent } = ctx;
  const mode = busmon ? COMM_MODE.BUSMONITOR : COMM_MODE.LINK;
  const [objectType, pid] = PROP.COMM_MODE;
  ctx.live();
  const con = await propRequest(ctx, true, PROP.COMM_MODE, buildPropWrite({ objectType, pid, data: [mode] }), { waits: T.modeMs, gapMs: T.gapMs });
  if (!con) throw usbError('usbInit', 'communication mode: no answer');
  if (con.error === null) return;
  const detail = `communication mode: error ${hex(con.error, 2)}h`;
  if (busmon) throw usbError('usbNoBusmonitor', detail);
  if (con.error === PROP_MISSING) { onEvent('mode-fixed', {}); return; }
  const now = await readProp(ctx, PROP.COMM_MODE);
  if (now?.[0] !== mode) throw usbError('usbInit', detail);
}

export async function setupCemi(ctx) {
  if (ctx.busmon) {
    const modes = word(await readProp(ctx, PROP.COMM_MODES_SUPPORTED));
    if (modes !== null && !(modes & 0x02)) throw usbError('usbNoBusmonitor', `supported modes ${hex(modes, 4)}h`);
  }
  await setCemiMode(ctx);
  const subnet = await readProp(ctx, PROP.SUBNET_ADDR);
  const device = await readProp(ctx, PROP.DEVICE_ADDR);
  const apdu = word(await readProp(ctx, PROP.MAX_APDU_LENGTH)) ?? DEFAULT_APDU;
  const medium = await readProp(ctx, PROP.MEDIUM_TYPE);
  const serial = await readProp(ctx, PROP.SERIAL_NUMBER);
  return {
    ia: subnet?.length === 1 && device?.length === 1 ? (subnet[0] << 8) | device[0] : null,
    maxApdu: Math.min(Math.max(apdu, DEFAULT_APDU), MAX_APDU),
    medium: medium && mediumOf(medium),
    serial: serial?.length === 6 ? serialText(serial) : null,
  };
}
