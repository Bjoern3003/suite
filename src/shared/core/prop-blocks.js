
export const PROP_MAX_ELEMS = 15;
export const PROP_HEAD = 5;

export function propElemsPerFrame(apdu, elemSize) {
  if (!Number.isInteger(apdu) || !Number.isInteger(elemSize) || elemSize < 1) throw new RangeError('apdu/elemSize');
  return Math.max(0, Math.min(PROP_MAX_ELEMS, Math.floor((apdu - PROP_HEAD) / elemSize)));
}

export function propBlocks(start, total, apdu, elemSize) {
  const per = propElemsPerFrame(apdu, elemSize);
  if (total > 0 && per < 1) throw new RangeError(`Element (${elemSize} Oktette) passt nicht in APDU ${apdu}`);
  const out = [];
  for (let at = 0; at < total; at += per) out.push({ start: start + at, count: Math.min(per, total - at) });
  return out;
}
