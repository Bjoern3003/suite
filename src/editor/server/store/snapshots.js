import { createCommon, STATE_DIRS, skipRel, migrateBackupsDir } from './snapshot-common.js';
import { createBackupFiles } from './backup-files.js';
import { createCheckpointFiles } from './checkpoint-files.js';

export { STATE_DIRS, skipRel, migrateBackupsDir };

export function createSnapshots(deps) {
  const c = createCommon(deps);
  const { notFound } = c;
  const backups = createBackupFiles(c, { exportBackup: (prj) => deps.exportBackup(prj) });
  const checkpoints = createCheckpointFiles(c);
  const part = (kind) => (kind === 'checkpoint' ? checkpoints : kind === 'backup' ? backups : null);
  const partOrThrow = (kind) => part(kind) ?? (() => { throw notFound(); })();

  function list(prj, box = null) {
    const { checkpoints: cps, used } = checkpoints.listWithUsage(prj);
    return { checkpoints: cps, checkpointsUsed: used, backups: backups.list(prj, box) };
  }

  function check(prj, kind, id) {
    if (kind === 'checkpoint') return checkpoints.check(prj, id);
    return backups.check(prj, id);
  }

  const newestCheckpoint = (prj, opts) => checkpoints.newest(prj, opts);
  const newestAutoBackup = (prj) => backups.newestAuto(prj);
  const pendingDigest = (prj, box, kind = 'checkpoint') => partOrThrow(kind).pendingDigest(prj, box);

  function prune(prj, now = Date.now(), { kind } = {}) {
    let n = 0;
    if (!kind || kind === 'checkpoint') n += checkpoints.prune(prj, now);
    if (!kind || kind === 'backup') n += backups.prune(prj, now);
    return n;
  }

  function sweepUnfinished(prj) { checkpoints.sweepUnfinished(prj); backups.sweepUnfinished(prj); }

  function remove(prj, kind, id) {
    if (kind === 'checkpoint') return checkpoints.remove(prj, id);
    if (kind === 'backup') return backups.remove(prj, id);
    throw notFound();
  }

  function create(prj, box, opts) {
    const { kind } = opts;
    if (!part(kind)) throw new Error('create: unbekannte Art');
    return kind === 'checkpoint' ? checkpoints.create(prj, box, opts) : backups.create(prj, box, opts);
  }

  const backupFile = (prj, id) => backups.fileInfo(prj, id);

  async function planRestore(prj, kind, id, box, { put, progress = () => {}, aborted = () => {}, tick = async () => {} }) {
    if (kind !== 'checkpoint') throw notFound();
    let done = 0;
    const step = async () => { aborted(); progress({ done: done++ }); if (done % 4 === 0) await tick(); };
    const r = await checkpoints.planRestore(prj, id, box, { put, step });
    c.forget(prj);
    return r;
  }
  const restoreWork = (prj, kind, id) => (kind === 'checkpoint' ? checkpoints.restoreWork(prj, id) : 0);

  const rekeyWork = (prj) => checkpoints.rekeyWork(prj) + backups.rekeyWork(prj);

  async function planRekey(prj, oldCipher, newCipher, { put, renamer = null, progress = () => {}, aborted = () => {}, tick = async () => {}, oldZip = null, newZip = null, oldPlain = null, newPlain = null }) {
    let done = 0;
    const step = async () => { aborted(); progress({ done: done++ }); if (done % 4 === 0) await tick(); };
    const moves = await checkpoints.planRekey(prj, oldCipher, newCipher, { put, renamer, step });
    moves.push(...await backups.planRekey(prj, oldCipher, newCipher, { put, step, oldZip, newZip, oldPlain, newPlain }));
    return moves;
  }

  const forget = (prj) => c.forget(prj);

  return {
    check, create, list, remove, prune, sweepUnfinished, warnOnce: c.warnOnce, clearWarned: c.clearWarned, newestCheckpoint, newestAutoBackup, pendingDigest, backupFile,
    planRestore, restoreWork, rekeyWork, planRekey, forget,
  };
}
