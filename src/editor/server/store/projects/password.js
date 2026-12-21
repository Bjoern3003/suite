
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../../../../shared/core/i18n.js';
import { createVault, isSealed, openVault, seal, unseal, VaultError } from '../../../../shared/server/vault.js';
import { renameSync } from '../../fs-retry.js';
import { REKEY, RESTORE, StoreError, UPGRADE, workDir, clearWork } from './base.js';
import { late } from './ctx.js';
import { discardDeferred, flushDeferred } from './deferred.js';
import { dropMemory } from './derive.js';
import { createRenamer } from './project-names.js';
import { clearIn, commitPlan, SECRET, tamperedError } from './io.js';
import { journalFile, recoverRaw, settleJournal } from './journal.js';
import { acquireLock, isWorkBusy, lockState as workLockState } from './work-owner.js';

export function createPassword(ctx) {
  const rawSettled = (ctx.rawSettled ??= new Map());
  const { appChangeRun, appChanging, kdf, cache, copying, exporting, infoCache, keys, rawCache, rekeying, restoring, snapshots, upgradeRun, upgrading, xmlFiles } = ctx;
  const { dirOf, exists, filesIn, isSealedDir, isStateRel, lockState, makeCheckpoint, productsGuard, productWritesAt, refreshSummary, sealRemaining, wrongPassword, zipMaterial } = late(ctx, 'dirOf', 'exists', 'filesIn', 'isSealedDir', 'isStateRel', 'lockState', 'makeCheckpoint', 'productsGuard', 'productWritesAt', 'refreshSummary', 'sealRemaining', 'wrongPassword', 'zipMaterial');

  const ownerToken = (ctx.ownerToken ??= crypto.randomUUID());
  const raisePending = (ctx.raisePending ??= new Set());
  const BUSY = {
    [REKEY]: () => new StoreError(409, 'Das Passwort des Projekts wird gerade geändert – bitte warten.', { code: 'rekeyBusy' }),
    [RESTORE]: () => new StoreError(409, 'Das Projekt wird gerade zurückgesetzt – bitte warten.', { code: 'restoreBusy' }),
    [UPGRADE]: () => new StoreError(409, N_('Das Schema des Projekts wird gerade angehoben – bitte warten.'), { code: 'upgradeBusy' }),
    other: () => new StoreError(409, N_('Am Projekt läuft gerade ein anderer Vorgang – bitte warten.'), { code: 'workBusy' }),
  };
  const appChangeBusy = () => new StoreError(409, N_('Die Applikation eines Geräts wird gerade gewechselt – bitte warten.'), { code: 'appChangeBusy' });
  const appChangeLockError = (prj) => (appChanging.has(prj) ? appChangeBusy() : null);
  const held = (prj) => !!ctx.prepareHold?.has(prj);
  const busyOf = (op) => (BUSY[op] ?? BUSY.other)();
  const workParentOf = (dir) => path.dirname(workDir(dir, REKEY));
  const acquireWork = (dir, op) => {
    if (!fs.existsSync(dir)) throw new StoreError(404, 'Projekt nicht gefunden.');
    let h;
    try { h = acquireLock(workParentOf(dir), ownerToken, op); } catch (e) { if (isWorkBusy(e)) throw busyOf(e.op ?? op); throw e; }
    const check = () => { try { h.check(); } catch { throw BUSY.other(); } };
    const discard = (root, { keepCommit = false } = {}) => {
      if (keepCommit && fs.existsSync(path.join(root, 'COMMIT'))) return true;
      try { fs.rmSync(path.join(root, h.nonce), { recursive: true, force: true }); } catch { }
      let mine = true;
      try { h.check(); } catch { mine = false; }
      if (mine) clearWork(root);
      return mine;
    };
    return { nonce: h.nonce, check, discard, lost: () => BUSY.other(), release: () => h.release() };
  };
  const ofHost = (st) => !!ctx.hostToken && st.token === ctx.hostToken && (st.op === 'duplicate' || (!!ctx.hostRaise && st.op === UPGRADE));
  const foreignBusy = (dir) => { const st = workLockState(workParentOf(dir), ownerToken); return st.state === 'foreign' && !ofHost(st) ? busyOf(st.op) : null; };
  const dirOrNull = (prj) => { try { return dirOf(prj); } catch { return null; } };
  const foreignWork = (prj) => { if (held(prj)) return true; const dir = dirOrNull(prj); return !!dir && !!foreignBusy(dir); };
  const upgradeLockError = (prj) => {
    if (upgrading.has(prj) || raisePending.has(prj)) return BUSY[UPGRADE]();
    const dir = dirOrNull(prj);
    if (!dir) return null;
    const st = workLockState(workParentOf(dir), ownerToken);
    return st.state === 'foreign' && st.op === UPGRADE && !ofHost(st) ? BUSY[UPGRADE]() : null;
  };
  const workLockError = (prj) => { const e = upgradeLockError(prj); if (e) return e; if (held(prj)) return BUSY.other(); const dir = dirOrNull(prj); return dir ? foreignBusy(dir) : null; };
  const relOf = (dir, file) => path.relative(dir, file).split(path.sep).join('/');
  const absOf = (dir, rel) => path.join(dir, ...rel.split('/'));

  function finishPlan(dir, name) {
    const root = workDir(dir, name);
    if (!fs.existsSync(root)) return false;
    const st = workLockState(workParentOf(dir), ownerToken);
    if (st.state === 'foreign') {
      if (fs.existsSync(path.join(root, 'COMMIT'))) throw busyOf(st.op ?? name);
      return false;
    }
    if (st.state === 'mine') return runPlan(dir, name, root);
    let h;
    try { h = acquireWork(dir, name); } catch (e) {
      if (e instanceof StoreError && e.extra?.code !== undefined) { if (fs.existsSync(path.join(root, 'COMMIT'))) throw e; return false; }
      throw e;
    }
    try { return runPlan(dir, name, root); } finally { h.release(); }
  }
  function runPlan(dir, name, root) {
    const still = () => { if (workLockState(workParentOf(dir), ownerToken).state !== 'mine') throw BUSY.other(); };
    let gone = 0;
    const removeOld = (file) => {
      still();
      if (!fs.existsSync(file)) return;
      const t = path.join(root, `.gone-${gone++}`);
      renameSync(file, t);
      try { still(); } catch (e) { if (!fs.existsSync(file)) renameSync(t, file); throw e; }
      fs.rmSync(t, { force: true });
    };
    let plan = null;
    try { plan = JSON.parse(fs.readFileSync(path.join(root, 'COMMIT'), 'utf8')); } catch { }
    if (!plan || !Array.isArray(plan.moves)) { clearWork(root); return false; }
    const fix = (rel) => (typeof rel === 'string' && rel.startsWith('archive/') && !fs.existsSync(path.join(dir, 'archive')) ? `backups/${rel.slice(8)}` : rel);
    if (plan.products === 'drop') { still(); productWritesAt(dir).drop(); }
    for (const m0 of plan.moves) {
      still();
      const m = { ...m0, from: fix(m0.from), to: fix(m0.to) };
      if (m.stage) {
        const s = path.join(root, ...m.stage.split('/'));
        if (fs.existsSync(s)) {
          fs.mkdirSync(path.dirname(absOf(dir, m.to)), { recursive: true });
          still();
          renameSync(s, absOf(dir, m.to));
        }
      }
      if (m.from && m.from !== m.to) removeOld(absOf(dir, m.from));
    }
    still();
    const v = plan.vault;
    if (v?.stage) {
      const s = path.join(root, ...v.stage.split('/'));
      if (fs.existsSync(s)) { still(); renameSync(s, path.join(dir, 'vault.json')); }
    } else if (v?.remove) {
      still();
      fs.rmSync(path.join(dir, 'vault.json'), { force: true });
    }
    still();
    if (plan.products === 'drop') productWritesAt(dir).tidy();
    clearWork(root);
    return true;
  }
  const finishRekey = (dir) => finishPlan(dir, REKEY);
  const finishRestore = (dir) => finishPlan(dir, RESTORE);
  const finishUpgrade = (dir) => finishPlan(dir, UPGRADE);

  const resume = (prj) => { if (!rekeying.has(prj) && !restoring.has(prj) && !upgrading.has(prj)) { const dir = dirOf(prj); finishRekey(dir); finishRestore(dir); finishUpgrade(dir); } };
  const busyCheck = (prj) => {
    if (rekeying.has(prj)) throw BUSY[REKEY]();
    if (restoring.has(prj)) throw BUSY[RESTORE]();
    if (upgrading.has(prj) && upgradeRun.prj !== prj) throw BUSY[UPGRADE]();
    if (appChanging?.has(prj) && appChangeRun?.prj !== prj) throw appChangeBusy();
    if (held(prj)) throw BUSY.other();
    const dir = dirOrNull(prj);
    const other = dir && foreignBusy(dir);
    if (other) throw other;
  };
  const busyHeavy = (prj, { flush = true, products = true } = {}) => {
    busyCheck(prj);
    if (copying.has(prj)) throw new StoreError(409, N_('Das Projekt wird gerade dupliziert – bitte warten.'), { code: 'duplicateBusy' });
    if (products) productsGuard(prj);
    if (flush) flushDeferred(dirOf(prj));
  };
  const exportBusy = (prj) => {
    if ((exporting.get(prj) ?? 0) > 0) throw new StoreError(409, N_('Das Projekt wird gerade exportiert – bitte warten, bis der Export fertig ist.'), { code: 'exportBusy' });
  };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  async function setPassword(prj, args = {}, opts = {}) {
    if (ctx.prepareRunning?.(prj)) {
      exportBusy(prj);
      openOld(prj, args);
      await ctx.stopPrepare(prj);
    }
    busyHeavy(prj, { flush: false });
    exportBusy(prj);
    const lock = acquireWork(dirOf(prj), REKEY);
    rekeying.add(prj);
    let r;
    try { r = await rekeyProject(prj, args, opts, lock); } finally { rekeying.delete(prj); lock.release(); }
    refreshSummary(prj);
    return r;
  }
  function openOld(prj, { password, newPassword }) {
    for (const v of [password, newPassword]) if (v !== undefined && v !== null && typeof v !== 'string') throw new StoreError(400, 'Ungültiges Passwort.');
    const dir = dirOf(prj);
    if (!isSealedDir(dir)) {
      if (!newPassword) throw new StoreError(409, 'Das Projekt hat kein Passwort.', { code: 'notEncrypted' });
      return null;
    }
    if (!password) throw new StoreError(400, 'Das Projekt ist verschlüsselt – bitte das Projektpasswort angeben.', { code: 'passwordRequired' });
    let meta = null;
    let cipher;
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'vault.json'), 'utf8')); } catch { }
    try { cipher = openVault(meta, password); } catch (e) {
      if (e instanceof VaultError) throw new StoreError(409, 'Die Schlüsseldatei des Projekts (vault.json) ist nicht lesbar.', { code: 'vault' });
      throw e;
    }
    if (!cipher) throw wrongPassword();
    return cipher;
  }
  async function rekeyProject(prj, { password, newPassword } = {}, { progress = () => {}, signal } = {}, lock = null) {
    const aborted = () => {
      if (signal?.aborted) throw new StoreError(409, 'Abgebrochen – das Passwort wurde nicht geändert.', { code: 'cancelled' });
    };
    progress({ step: 'check' });
    await tick();
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    const next = newPassword || null;
    const dir = dirOf(prj);
    finishRekey(dir);
    if (!restoring.has(prj) && !upgrading.has(prj)) { finishRestore(dir); finishUpgrade(dir); }
    const oldBox = { dir, cipher: openOld(prj, { password, newPassword }) };
    recoverRaw(oldBox, rawSettled);
    if (oldBox.cipher) sealRemaining(prj, oldBox);
    snapshots.sweepUnfinished(prj);
    makeCheckpoint(prj, oldBox, 'password', { prune: false });
    const vault = next ? createVault(next, { kdf }) : null;
    const toBox = { dir, cipher: vault?.cipher ?? null };

    settleJournal(oldBox, rawSettled);
    if (fs.existsSync(journalFile(oldBox))) throw new StoreError(409, N_('Das Änderungsprotokoll des Projekts lässt sich nicht zusammenschreiben – das Passwort wird nicht geändert.'), { code: 'journalBusy' });
    flushDeferred(dir);
    const files = filesIn(dir).filter((r) => !isStateRel(r) && r !== 'knxproj/journal');
    const snapWork = snapshots.rekeyWork(prj);
    const renamer = createRenamer(oldBox, toBox);
    files.sort((a, b) => renamer.first(b) - renamer.first(a));

    const root = workDir(dir, REKEY);
    const sub = lock?.nonce ?? crypto.randomUUID();
    fs.mkdirSync(path.join(root, sub, 'files'), { recursive: true });
    const moves = [];
    let n = 0;
    const stage = (from, to, data) => {
      const name = `${sub}/files/${n++}`;
      const f = path.join(root, ...name.split('/'));
      fs.writeFileSync(f, toBox.cipher ? seal(toBox.cipher, data) : data, { mode: SECRET });
      let ok = false;
      try { const back = fs.readFileSync(f); ok = (toBox.cipher ? unseal(toBox.cipher, back) : back).equals(data); } catch { ok = false; }
      if (!ok) throw new StoreError(500, 'Umschlüsseln fehlgeschlagen – das Projekt bleibt unverändert.');
      moves.push({ from, to, stage: name });
    };
    const put = (bytes) => {
      const name = `${sub}/files/${n++}`;
      fs.writeFileSync(path.join(root, ...name.split('/')), bytes, { mode: SECRET });
      return name;
    };
    try {
      const total = files.length + snapWork;
      progress({ step: 'files', done: 0, total });
      let done = 0;
      for (const rel of files) {
        aborted();
        progress({ step: 'files', done: done++ });
        if (done % 4 === 0) await tick();
        if (rel === 'vault.json') continue;
        if (rel.endsWith('.seal-tmp')) { moves.push({ from: rel, to: null, stage: null }); continue; }
        if (rel === 'summary.json') { if (!next) moves.push({ from: rel, to: null, stage: null }); continue; }
        let buf = fs.readFileSync(absOf(dir, rel));
        if (clearIn(dir, rel)) continue;
        const derived = rel.startsWith('cache/');
        if (isSealed(buf)) {
          if (!oldBox.cipher) { if (derived) { moves.push({ from: rel, to: null, stage: null }); continue; } throw tamperedError(); }
          try { buf = unseal(oldBox.cipher, buf); } catch (e) {
            if (!(e instanceof VaultError)) throw e;
            if (derived) { moves.push({ from: rel, to: null, stage: null }); continue; }
            throw tamperedError();
          }
        }
        const to = renamer.path(rel, buf);
        if (to) stage(rel, to.path, buf); else moves.push({ from: rel, to: null, stage: null });
      }
      if (next && !oldBox.cipher) moves.push({ from: 'summary.json', to: null, stage: null });
      const { zip: oldZip, plain: oldPlain } = zipMaterial(oldBox.cipher ? password : null);
      const { zip: newZip, plain: newPlain } = zipMaterial(next);
      moves.push(...await snapshots.planRekey(prj, oldBox.cipher, toBox.cipher, { put, renamer, oldZip, newZip, oldPlain, newPlain, progress: (x) => progress({ step: 'files', done: files.length + x.done }), aborted, tick }));
      aborted();
      progress({ step: 'files', done: total, total });
      progress({ step: 'finish', cancellable: false });
      await tick();
      if (vault) fs.writeFileSync(path.join(root, sub, 'vault.new'), JSON.stringify(vault.meta, null, 2), { mode: SECRET });
      await commitPlan(root, { moves, vault: vault ? { stage: `${sub}/vault.new` } : { remove: true } }, { tick, check: () => lock?.check() });
    } catch (e) {
      if (lock) { if (!lock.discard(root)) throw lock.lost(); } else clearWork(root);
      throw e;
    }
    let lateError = null;
    try { finishRekey(dir); } catch (e) { lateError = e; }
    for (const k of cache.keys()) if (k.startsWith(prj + '/')) cache.delete(k);
    for (const c of [rawCache, infoCache, xmlFiles]) c.delete(prj);
    discardDeferred(dir);
    dropMemory(prj, 'password');
    snapshots.forget(prj);
    if (vault) {
      keys.set(prj, { cipher: vault.cipher, ...zipMaterial(next) });
    } else keys.delete(prj);
    if (lateError) throw new StoreError(500, N_('Die Passwortänderung wurde übernommen und wird beim nächsten Zugriff auf das Projekt abgeschlossen: {detail}'), { code: 'rekeyCommitted', committed: true }, { detail: String(lateError?.message ?? lateError) });
    return lockState(prj);
  }

  return { appChangeBusy, appChangeLockError, busyCheck, upgradeLockError, workLockError, foreignWork, acquireWork, busyHeavy, exportBusy, finishRekey, finishRestore, finishUpgrade, relOf, resume, setPassword, tick };
}
