import path from 'node:path';

export function buildDate(env = process.env, now = new Date()) {
  const epoch = Number(env.SOURCE_DATE_EPOCH);
  return env.SOURCE_DATE_EPOCH && Number.isFinite(epoch) ? new Date(epoch * 1000) : now;
}

export function buildStamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  const day = `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}`;
  const time = `${p(date.getUTCHours())}${p(date.getUTCMinutes())}`;
  return {
    iso: date.toISOString(),
    file: `${day}-${time}`,
    version: `${date.getUTCFullYear()}.${p(date.getUTCMonth() + 1)}.${p(date.getUTCDate())}-${time}`,
    semver: `${date.getUTCFullYear()}.${date.getUTCMonth() + 1}.${date.getUTCDate()}`,
    fileVersion: `${date.getUTCFullYear()}.${date.getUTCMonth() + 1}.${date.getUTCDate()}.${date.getUTCHours() * 100 + date.getUTCMinutes()}`,
    bundle: `${day}.${time}`,
    label: `${date.getUTCFullYear()}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())} ${p(date.getUTCHours())}:${p(date.getUTCMinutes())}`,
  };
}

export function epochOf(date) {
  return String(Math.floor(date.getTime() / 1000));
}

export function buildOutDir(stamp, base) {
  return path.resolve(base);
}

export function builderArgs(stamp) {
  return [`-c.extraMetadata.version=${stamp.semver}`, `-c.buildVersion=${stamp.fileVersion}`, `-c.mac.bundleVersion=${stamp.bundle}`];
}
