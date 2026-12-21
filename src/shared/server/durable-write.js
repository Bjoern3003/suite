import fs from 'node:fs';
import path from 'node:path';

const FSYNC_UNSUPPORTED = ['EINVAL', 'ENOTSUP', 'EPERM', 'ENOSYS'];

export function fsyncFile(file, { fsImpl = fs } = {}) {
  const fd = fsImpl.openSync(file, 'r+');
  try {
    try { fsImpl.fsyncSync(fd); } catch (e) { if (!FSYNC_UNSUPPORTED.includes(e?.code)) throw e; }
  } finally { fsImpl.closeSync(fd); }
}

export function fsyncDir(dir, { fsImpl = fs, platform = process.platform } = {}) {
  if (platform === 'win32') return;
  let fd;
  try {
    fd = fsImpl.openSync(dir, 'r');
    fsImpl.fsyncSync(fd);
  } catch { } finally {
    try { if (fd !== undefined) fsImpl.closeSync(fd); } catch { }
  }
}

export function writeFileDurable(file, data, { mode, fsImpl = fs } = {}) {
  fsImpl.writeFileSync(file, data, mode === undefined ? undefined : { mode });
  fsyncFile(file, { fsImpl });
}

export function writeFileAtomicDurable(file, data, { fsImpl = fs, rename = null, backup = null, mode, tmp = `${file}.tmp`, platform = process.platform } = {}) {
  const dir = path.dirname(file);
  fsImpl.mkdirSync(dir, { recursive: true });
  try {
    writeFileDurable(tmp, data, { mode, fsImpl });
    if (backup && fsImpl.existsSync(file)) fsImpl.copyFileSync(file, backup);
    (rename ?? ((from, to) => fsImpl.renameSync(from, to)))(tmp, file);
  } catch (e) {
    try { fsImpl.rmSync(tmp, { force: true }); } catch { }
    throw e;
  }
  fsyncDir(dir, { fsImpl, platform });
}
