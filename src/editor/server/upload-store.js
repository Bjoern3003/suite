import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform, pipeline } from 'node:stream';

export const BLOCK = 1024 * 1024;
const TAG = 16;

const nonce = (i) => { const n = Buffer.alloc(12); n.writeBigUInt64BE(BigInt(i), 4); return n; };
const sealedSize = (size) => size + Math.ceil(size / BLOCK) * TAG;

class Seal extends Transform {
  constructor(key) {
    super();
    this.key = key;
    this.n = 0;
    this.size = 0;
    this.parts = [];
    this.held = 0;
    this.hash = crypto.createHash('sha256');
  }
  seal(plain) {
    const c = crypto.createCipheriv('aes-256-gcm', this.key, nonce(this.n++));
    this.push(Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]));
  }
  _transform(chunk, _enc, cb) {
    try {
      this.hash.update(chunk);
      this.size += chunk.length;
      this.parts.push(chunk);
      this.held += chunk.length;
      while (this.held >= BLOCK) {
        const all = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
        this.seal(all.subarray(0, BLOCK));
        const rest = all.subarray(BLOCK);
        this.parts = rest.length ? [Buffer.from(rest)] : [];
        this.held = rest.length;
      }
      cb();
    } catch (e) { cb(e); }
  }
  _flush(cb) {
    try {
      if (this.held) this.seal(this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts));
      this.parts = [];
      cb();
    } catch (e) { cb(e); }
  }
}

export function createUploadStore({ dir, log = () => {} } = {}) {
  if (!dir) throw new Error('createUploadStore: dir fehlt');

  function handleOf(file, key, size, sha256) {
    let removed = false;
    const blockAt = (fd, i, into) => {
      const plainLen = Math.min(BLOCK, size - i * BLOCK);
      const block = Buffer.allocUnsafe(plainLen + TAG);
      const got = fs.readSync(fd, block, 0, plainLen + TAG, i * (BLOCK + TAG));
      if (got !== plainLen + TAG) throw new Error('Upload: Zwischendatei unvollständig');
      const d = crypto.createDecipheriv('aes-256-gcm', key, nonce(i));
      d.setAuthTag(block.subarray(plainLen, plainLen + TAG));
      const plain = d.update(block.subarray(0, plainLen));
      d.final();
      if (into) plain.copy(into);
      return plain;
    };
    const open = () => {
      if (removed) throw new Error('Upload: bereits gelöscht');
      const fd = fs.openSync(file, 'r');
      if (fs.fstatSync(fd).size !== sealedSize(size)) { fs.closeSync(fd); throw new Error('Upload: Zwischendatei unvollständig'); }
      return fd;
    };
    return {
      size,
      sha256,
      read() {
        const fd = open();
        try {
          const out = Buffer.allocUnsafe(size);
          for (let i = 0, off = 0; off < size; i++) { off += blockAt(fd, i, out.subarray(off)).length; }
          return out;
        } finally { fs.closeSync(fd); }
      },
      source() {
        const fd = open();
        let last = -1;
        let lastPlain = null;
        const block = (i) => { if (i !== last) { lastPlain = blockAt(fd, i); last = i; } return lastPlain; };
        return {
          size,
          read(start, end) {
            const to = Math.min(end, size);
            const out = Buffer.allocUnsafe(Math.max(0, to - start));
            for (let o = start; o < to;) {
              const i = Math.floor(o / BLOCK);
              const b = block(i);
              const from = o - i * BLOCK;
              const n = Math.min(b.length - from, to - o);
              b.copy(out, o - start, from, from + n);
              o += n;
            }
            return out;
          },
          close() { try { fs.closeSync(fd); } catch { } },
        };
      },
      stream() {
        const fd = open();
        const n = Math.ceil(size / BLOCK);
        let i = 0;
        let closed = false;
        return new Readable({
          read() {
            try {
              if (i >= n) { this.push(null); return; }
              this.push(blockAt(fd, i++));
            } catch (e) { this.destroy(e); }
          },
          destroy(e, cb) { if (!closed) { closed = true; try { fs.closeSync(fd); } catch { } } cb(e); },
        });
      },
      remove() {
        if (removed) return;
        removed = true;
        try { fs.rmSync(file, { force: true }); } catch (e) { log(`Upload: Zwischendatei nicht gelöscht: ${e?.message ?? e}`); }
      },
    };
  }

  function writer() {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `up-${crypto.randomBytes(12).toString('hex')}.enc`);
    const key = crypto.randomBytes(32);
    const fd = fs.openSync(file, 'wx', 0o600);
    const hash = crypto.createHash('sha256');
    let held = [];
    let heldLen = 0;
    let n = 0;
    let size = 0;
    let handle = null;
    let fdOpen = true;
    const sealBlock = (plain) => {
      const c = crypto.createCipheriv('aes-256-gcm', key, nonce(n++));
      fs.writeSync(fd, Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]));
    };
    const finish = () => {
      if (handle) return handle;
      if (heldLen) sealBlock(held.length === 1 ? held[0] : Buffer.concat(held));
      held = [];
      fs.closeSync(fd);
      fdOpen = false;
      handle = handleOf(file, key, size, hash.digest('hex'));
      return handle;
    };
    return {
      write(buf) {
        hash.update(buf);
        size += buf.length;
        held.push(buf);
        heldLen += buf.length;
        while (heldLen >= BLOCK) {
          const all = held.length === 1 ? held[0] : Buffer.concat(held);
          sealBlock(all.subarray(0, BLOCK));
          const rest = all.subarray(BLOCK);
          held = rest.length ? [Buffer.from(rest)] : [];
          heldLen = rest.length;
        }
      },
      end: finish,
      verifySource: async () => finish().source(),
      abort() {
        if (fdOpen) { fdOpen = false; try { fs.closeSync(fd); } catch { } }
        if (handle) handle.remove(); else { try { fs.rmSync(file, { force: true }); } catch { } }
      },
    };
  }

  const storage = {
    _handleFile(req, file, cb) {
      let target;
      try {
        fs.mkdirSync(dir, { recursive: true });
        target = path.join(dir, `up-${crypto.randomBytes(12).toString('hex')}.enc`);
      } catch (e) { return cb(e); }
      const key = crypto.randomBytes(32);
      const seal = new Seal(key);
      const out = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
      pipeline(file.stream, seal, out, (e) => {
        if (e) {
          try { fs.rmSync(target, { force: true }); } catch { }
          return cb(e);
        }
        cb(null, { path: undefined, size: seal.size, upload: handleOf(target, key, seal.size, seal.hash.digest('hex')) });
      });
    },
    _removeFile(_req, file, cb) {
      try { file.upload?.remove(); } catch { }
      cb(null);
    },
  };

  function sweep() {
    let list = [];
    try { list = fs.readdirSync(dir); } catch { return 0; }
    let n = 0;
    for (const f of list) {
      try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); n++; } catch { }
    }
    if (n) log(`Unfertiger Vorgang (Import, Kopie oder Löschen) beim Start entfernt: ${n} hochgeladene Datei(en) im Arbeitsordner`);
    return n;
  }

  return { storage, sweep, writer, dir };
}
