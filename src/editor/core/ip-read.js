export const IP_OBJECT_TYPE = 11;
export const PID_OBJECT_TYPE = 1;
export const PID_CURRENT_IP_ADDRESS = 57;
const MAX_OBJECT_INDEX = 15;

export function parseCurrentIp(bytes) {
  if (!bytes || bytes.length < 4) return null;
  const b = Array.from(bytes).slice(0, 4);
  return b.every((x) => x === 0) ? null : b.join('.');
}

async function findIpObject(session) {
  for (let i = 1; i <= MAX_OBJECT_INDEX; i++) {
    const d = await session.readProp(PID_OBJECT_TYPE, i);
    if (d && d.length >= 2 && ((d[0] << 8) | d[1]) === IP_OBJECT_TYPE) return i;
  }
  return null;
}

export async function readCurrentIp(session, { ext, index = null } = {}) {
  const viaExt = async () => parseCurrentIp((await session.readPropExt(IP_OBJECT_TYPE, 1, PID_CURRENT_IP_ADDRESS))?.data);
  if (ext === true) return viaExt();
  const object = Number.isInteger(index) ? index : await findIpObject(session);
  if (object !== null) return parseCurrentIp(await session.readProp(PID_CURRENT_IP_ADDRESS, object));
  return ext === false ? null : viaExt();
}
