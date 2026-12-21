import { TESTSUITE_ADDIN_ID, TESTS_ENTRY, LEGACY_SUITE_ENTRY, testEntryName, parseSuite, parseTest, serializeEntry, entryFits, emptySuite, emptyTest, addFolder as addFolderOp, renameFolder as renameFolderOp,
  removeFolder as removeFolderOp, testIdsOfFolder, addTest as addTestOp, addTestAfter as addTestAfterOp, copySteps, renameTest as renameTestOp, removeTest as removeTestOp, findTest, newId } from '../core/testsuite.js';
import { historyLabel } from './testsuite-text.js';

const messageOf = (e) => (typeof e?.message === 'string' && e.message ? e.message : String(e ?? ''));

export function createTestsuiteRegistry({ api, onError = () => {}, unlock = null } = {}) {
  const projects = new Map();
  let alive = true;
  const data = () => api.projects.addinData;

  function createStand(prj) {
    const subs = new Set();
    let status = 'loading';
    let error = '';
    let suite = null;
    let unreadable = false;
    let legacy = false;
    let tests = new Map();
    let dirty = new Map();
    let step = null;
    let waiting = [];
    let saving = 0;
    let queue = Promise.resolve(true);
    let epoch = 0;
    let gone = false;
    const notify = () => { for (const fn of [...subs]) fn(); };

    async function readSuite() {
      let bytes = await data().get(prj, TESTSUITE_ADDIN_ID, TESTS_ENTRY);
      const old = await data().get(prj, TESTSUITE_ADDIN_ID, LEGACY_SUITE_ENTRY);
      bytes ??= old;
      const found = { legacy: old !== null };
      if (bytes === null) return { ...found, suite: emptySuite(), unreadable: false };
      const parsed = parseSuite(bytes);
      return parsed ? { ...found, suite: parsed, unreadable: false } : { ...found, suite: null, unreadable: true };
    }
    async function reload({ ask = true } = {}) {
      const mine = ++epoch;
      try {
        let got;
        try { got = await readSuite(); } catch (e) {
          if (e?.status === 423 && ask && unlock && await unlock(prj, e.data)) got = await readSuite(); else throw e;
        }
        if (mine !== epoch || gone) return;
        if (!pendingName(TESTS_ENTRY) || !suite) { suite = got.suite; unreadable = got.unreadable; }
        legacy = got.legacy;
        tests = new Map([...tests].filter(([id]) => pendingName(testEntryName(id))));
        status = 'ready';
        error = '';
      } catch (e) {
        if (mine !== epoch || gone) return;
        status = 'failed';
        error = messageOf(e);
        suite = null;
      }
      notify();
    }

    const pendingName = (name) => dirty.has(name) || waiting.some((g) => g.ops.some((o) => o.name === name));

    async function readCell(id) {
      const bytes = await data().get(prj, TESTSUITE_ADDIN_ID, testEntryName(id));
      if (bytes === null) return { state: 'ready', test: emptyTest(id) };
      const parsed = parseTest(bytes, id);
      return parsed ? { state: 'ready', test: parsed } : { state: 'unreadable', test: null };
    }

    async function refresh() {
      await flush();
      if (status !== 'ready') return reload();
      const mine = ++epoch;
      try {
        const got = await readSuite();
        const cells = new Map();
        for (const [id, cell] of [...tests]) if (cell.state !== 'loading' && got.suite && findTest(got.suite, id)) cells.set(id, await readCell(id));
        if (mine !== epoch || gone) return;
        if (!pendingName(TESTS_ENTRY)) { suite = got.suite; unreadable = got.unreadable; }
        legacy = got.legacy;
        for (const [id, cell] of tests) if (pendingName(testEntryName(id))) cells.set(id, cell);
        tests = cells;
        notify();
      } catch {
        if (mine === epoch && !gone) await reload();
      }
    }

    async function load(id) {
      if ((tests.has(id) && tests.get(id).state !== 'failed') || !suite) return;
      tests.set(id, { state: 'loading', test: null });
      notify();
      const mine = epoch;
      let cell;
      try {
        cell = await readCell(id);
      } catch (e) {
        if (mine === epoch && !gone) { tests.set(id, { state: 'failed', test: null, error: messageOf(e) }); notify(); }
        return;
      }
      if (mine !== epoch || gone || !tests.has(id)) return;
      tests.set(id, cell);
      notify();
    }

    async function loadedTest(id) {
      await load(id);
      while (tests.get(id)?.state === 'loading' && !gone) await new Promise((r) => { const done = () => { subs.delete(done); r(); }; subs.add(done); });
      return tests.get(id) ?? null;
    }

    const entryOf = (name) => {
      if (name === TESTS_ENTRY) return suite;
      const id = name.slice('test-'.length);
      return tests.get(id)?.test ?? null;
    };
    function seal() {
      if (!dirty.size) return;
      const migrate = legacy && !!suite && !unreadable;
      if (migrate) { dirty.set(TESTS_ENTRY, 'set'); dirty.set(LEGACY_SUITE_ENTRY, 'delete'); }
      const ops = [];
      let tooLarge = false;
      for (const [name, kind] of dirty) {
        if (kind === 'delete') { ops.push({ name, delete: true }); continue; }
        const obj = entryOf(name);
        if (!obj) continue;
        const bytes = serializeEntry(obj);
        if (!entryFits(bytes)) tooLarge = true;
        ops.push({ name, data: bytes });
      }
      if (ops.length) waiting.push({ ops, step, migrate, tooLarge });
      dirty = new Map();
      step = null;
    }
    function send(group) {
      const batch = () => data().batch(prj, TESTSUITE_ADDIN_ID, group.ops);
      if (typeof api.op !== 'function') return batch();
      return api.op(group.step, batch, { match: (path) => path.includes(`/addin-data/${TESTSUITE_ADDIN_ID}`) });
    }
    async function run() {
      seal();
      while (waiting.length && !gone) {
        const group = waiting[0];
        if (group.tooLarge) { await recover(Object.assign(new Error(''), { code: 'tooLarge' })); return false; }
        saving += 1;
        try {
          try { await send(group); } catch (e) {
            if (e?.status !== 423 || !unlock || gone) { await recover(e); return false; }
            if (!await unlock(prj, e.data)) { await recover(e, { ask: false }); return false; }
            try { await send(group); } catch (e2) { await recover(e2); return false; }
          }
        } finally { saving -= 1; }
        waiting.shift();
        if (group.migrate) legacy = false;
      }
      return true;
    }
    async function recover(e, opts) {
      dirty = new Map();
      step = null;
      waiting = [];
      try { onError(messageOf(e), e); } catch { }
      await reload(opts);
    }
    const flush = () => { queue = queue.then(run); return queue; };
    const busy = () => dirty.size > 0 || waiting.length > 0 || saving > 0;
    const mark = (name, kind) => {
      if (!dirty.size) queueMicrotask(seal);
      dirty.set(name, kind);
    };
    const describe = (action, id, name, n) => { step ??= { label: historyLabel(action, name, n), object: { kind: 'testtool', id } }; };
    const testName = (id) => findTest(suite, id)?.test.name ?? '';
    const folderName = (id) => suite.folders.find((f) => f.id === id)?.name ?? '';

    const canEdit = () => status === 'ready' && !!suite && !unreadable;
    async function changeSuite(next, names = [], [action, id, name] = []) {
      if (!canEdit()) return false;
      if ((next !== suite || names.length) && action) describe(action, id, name);
      if (next !== suite) { suite = next; mark(TESTS_ENTRY, 'set'); }
      for (const [name, kind] of names) mark(name, kind);
      notify();
      return flush();
    }
    return {
      prj,
      get status() { return status; },
      get error() { return error; },
      get suite() { return suite; },
      get unreadable() { return unreadable; },
      editable: canEdit,
      testOf: (id) => tests.get(id) ?? null,
      subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
      load, loadedTest, reload: () => reload(), refresh, flush, busy,
      async addFolder(name) {
        if (!canEdit()) return null;
        const id = newId();
        return (await changeSuite(addFolderOp(suite, name, id), [], ['addFolder', id, name])) ? id : null;
      },
      renameFolder: async (id, name) => canEdit() && folderName(id) !== name && changeSuite(renameFolderOp(suite, id, name), [], ['renameFolder', id, name]),
      async removeFolder(id) {
        if (!canEdit()) return false;
        const ids = testIdsOfFolder(suite, id);
        for (const x of ids) tests.delete(x);
        return changeSuite(removeFolderOp(suite, id), ids.map((x) => [testEntryName(x), 'delete']), ['removeFolder', id, folderName(id)]);
      },
      async addTest(folderId, name) {
        if (!canEdit()) return null;
        const id = newId();
        tests.set(id, { state: 'ready', test: emptyTest(id) });
        const ok = await changeSuite(addTestOp(suite, folderId, name, id), [[testEntryName(id), 'set']], ['addTest', id, name]);
        return ok ? id : null;
      },
      renameTest: async (id, name) => canEdit() && testName(id) !== name && changeSuite(renameTestOp(suite, id, name), [], ['renameTest', id, name]),
      async duplicateTest(id, name) {
        if (!canEdit() || !findTest(suite, id)) return null;
        const cell = await loadedTest(id);
        if (cell?.state !== 'ready' || !canEdit() || !findTest(suite, id)) return null;
        const copy = newId();
        tests.set(copy, { state: 'ready', test: { ...structuredClone(cell.test), id: copy, steps: copySteps(cell.test.steps) } });
        const ok = await changeSuite(addTestAfterOp(suite, id, name, copy), [[testEntryName(copy), 'set']], ['duplicateTest', copy, name]);
        return ok ? copy : null;
      },
      async removeTest(id) {
        if (!canEdit() || !findTest(suite, id)) return false;
        const name = testName(id);
        tests.delete(id);
        return changeSuite(removeTestOp(suite, id), [[testEntryName(id), 'delete']], ['removeTest', id, name]);
      },
      async editTest(id, fn, { action = 'change', n = 1 } = {}) {
        const cell = tests.get(id);
        if (!canEdit() || cell?.state !== 'ready') return false;
        const next = fn(cell.test);
        if (!next || next === cell.test || JSON.stringify(next) === JSON.stringify(cell.test)) return true;
        describe(action, id, testName(id), n);
        tests.set(id, { state: 'ready', test: next });
        mark(testEntryName(id), 'set');
        notify();
        return flush();
      },
      destroy() { gone = true; subs.clear(); },
    };
  }

  return {
    acquire(prj) {
      if (!alive) return null;
      let slot = projects.get(prj);
      if (!slot) {
        slot = { stand: createStand(prj), count: 0 };
        projects.set(prj, slot);
        slot.stand.reload();
      }
      slot.count += 1;
      const stand = slot.stand;
      let released = false;
      const offs = new Set();
      return Object.assign(Object.create(stand), {
        subscribe(fn) { const off = stand.subscribe(fn); offs.add(off); return () => { off(); offs.delete(off); }; },
        release() {
          if (released) return;
          released = true;
          for (const off of offs) off();
          offs.clear();
          slot.count -= 1;
          if (slot.count > 0) return;
          stand.flush().finally(() => { if (slot.count === 0 && projects.get(prj) === slot) { projects.delete(prj); stand.destroy(); } });
        },
      });
    },
    peek: (prj) => projects.get(prj)?.stand ?? null,
    destroy() { alive = false; for (const { stand } of projects.values()) stand.destroy(); projects.clear(); },
  };
}
