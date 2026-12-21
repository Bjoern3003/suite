import { sentName } from '../../../core/symbol-names.js';
import { SENT_UNKNOWN, parseSent, serializeSent } from '../../../core/symbol-sent.js';

export { SENT_UNKNOWN, parseSent, serializeSent };

export async function readSent(context, pa, count) {
  const name = sentName(pa);
  return parseSent(name ? await context.projectData.get(name) : null, count);
}

export async function writeSent(context, pa, sent) {
  const name = sentName(pa);
  if (!name) return;
  await context.projectData.set(name, serializeSent(sent));
}

const store = new Map();

const keyOf = (context) => `${context?.device?.project?.id ?? ''}/${context?.device?.id ?? ''}`;

export function getSent(context, count) {
  const hit = store.get(keyOf(context));
  const out = new Uint16Array(count).fill(SENT_UNKNOWN);
  if (hit) out.set(hit.subarray(0, count));
  return out;
}

export function setSent(context, sent) {
  store.set(keyOf(context), Uint16Array.from(sent));
}

export const clearSent = () => store.clear();
