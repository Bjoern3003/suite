import { el, NO_AUTOFILL } from '../../shared/ui/dom.js';
import { t, tn } from '../../shared/ui/i18n.js';
import { setTip } from '../../shared/ui/tooltip.js';
import { createViewFrame } from '../../shared/ui/side-nav.js';
import { createDropButton } from '../../shared/ui/drop-button.js';
import { createContextMenu } from '../../shared/ui/context-menu.js';
import { createTopologyTree } from '../../shared/ui/topology-tree.js';
import { ask } from '../../shared/ui/dialog.js';
import { createDiagTabBar } from './diagnostics-tab-bar.js';
import { createTestFlow } from './test-flow.js';
import { rememberGa } from './recent-gas.js';
import { createMultiStepForm, createStepForm, stepChanges, stepWithGa, withDefaultValue } from './testsuite-form.js';
import { gaPatch } from './testsuite-ga-field.js';
import { droppedGas } from './testsuite-drop.js';
import { isComDrag } from '../../shared/ui/topology-tree.js';
import { dsec } from '../../shared/ui/props-panel.js';
import { kindIcon, kindLabel, copyName } from './testsuite-text.js';
import { GA_STEP_KINDS, KIND, KINDS, STEPS_MAX, resolveStep, canAddSteps, convertStep, copySteps, findTest, insertSteps, moveSteps, moveStepsBy, newStep, removeSteps, stepData, updateStep, validateStep } from '../core/testsuite.js';
import { ROOT_ICON, treeNodes, expandedOf, treeFreeItems, folderItems, testItems, stepItems, flowFreeItems, dropKindItems } from './testsuite-menus.js';
import { readViewState, saveViewState } from './testsuite-view-state.js';

const hint = (text) => el('div', 'diag-pane-hint test-hint', {}, el('p', '', { text }));
const emptyNote = (text) => el('div', 'props-empty', { text });

export function createTestsuiteView(ctx, { registry, names: namesSource, clipboard = new Map(), menu, main, project = '', slot = 'upper', readonly = false }) {
  let prj = project;
  let ro = !!readonly;
  let stand = null;
  let names = null;
  let vs = readViewState(prj, slot);
  let form = null;
  let formStyle = null;
  let info = null;
  let pressed = false;
  let treeStale = false;
  let destroyed = false;
  const offs = [];
  const cm = createContextMenu();
  const ac = new AbortController();

  const tools = {};
  const btn = (icon, text, hint, prio, onClick) => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-fit-prio': String(prio) }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text }));
    setTip(b, () => hint, { label: hint, at: 'element' });
    b.addEventListener('click', onClick);
    return b;
  };
  const addMenu = createDropButton({ icon: 'plus', text: t('Hinzufügen'), items: () => KINDS.map((k) => ({ kind: k, label: kindLabel(k, t), icon: kindIcon(k) })), onPick: (k) => addStep(k) });
  tools.add = addMenu.element;
  tools.add.dataset.fitPrio = '2';
  setTip(tools.add, () => t('Element hinzufügen'), { label: t('Element hinzufügen'), at: 'element' });
  tools.up = btn('arrow-up', t('Nach oben'), t('Nach oben (Strg+Umschalt+↑)'), 0, () => moveBy(-1));
  tools.down = btn('arrow-down', t('Nach unten'), t('Nach unten (Strg+Umschalt+↓)'), 0, () => moveBy(1));
  tools.del = btn('delete-outline', t('Löschen'), t('Löschen (Entf)'), 1, () => deleteSelected());

  const editTools = el('span', 'test-edit-tools', {}, tools.add, tools.up, tools.down, tools.del);
  let toolNodes = [editTools];
  const frame = createViewFrame({ icon: 'playlist-check', title: t('Testtool'), items: [], tabbed: true, ownTabs: true, nav: false, cls: 'test-frame', toolWrap: false, tools: toolNodes });
  const flow = createTestFlow(null, {
    ariaLabel: t('Ablauf'),
    onSelect: ({ ids }) => { vs.steps = ids; saveVs(); syncTools(); if (treeSide()) infoRefresh(); else propsChanged(); },
    onMove: ({ ids, target }) => edit((test) => moveSteps(test, ids, target), 'move', ids.length),
    onMoveBy: ({ ids, delta }) => { edit((test) => moveStepsBy(test, ids, delta), 'move', ids.length); flow.focus(); },
    onDelete: ({ ids }) => deleteIds(ids),
    onCopy: ({ ids }) => copyIds(ids, false),
    onCut: ({ ids }) => copyIds(ids, true),
    onPaste: () => paste(),
    onRename: ({ id }) => focusName(id),
    onContextMenu: stepMenu,
    onSetGa: ({ id, ga }) => setGa(id, ga),
    onDropSources: dropSources,
  });
  const hintHost = el('div', 'test-hint-host', {});
  frame.main.append(flow.element, hintHost);
  main.replaceChildren(frame.element);
  menu.classList.add('test-tree');

  const tree = createTopologyTree(menu, {
    nodes: [], selected: 'root', expanded: expandedOf(new Set(vs.closed), null),
    onSelect: (n) => {
      if (n.key.startsWith('t:')) { openTest(n.key.slice(2)); return; }
      vs.key = n.key; vs.open = null; vs.steps = [];
      saveVs(); render(); propsChanged();
    },
    onToggle: (n) => toggleFolders([n]),
    onFold: (list) => toggleFolders(list),
    menu: (n) => {
      const off = !editable();
      if (n.key === 'root') return treeFreeItems(off);
      if (n.key.startsWith('f:')) return folderItems(off || folderRunning(n.key.slice(2)));
      const id = n.key.slice(2);
      const run = ctx.testRun;
      return testItems(off || testRunning(id), run?.menuItems?.(prj, id) ?? [], off);
    },
    onMenu: (n, action) => treeAction(n, action),
  });
  menu.addEventListener('contextmenu', (e) => {
    if (e.target.closest?.('.topology-row') || ac.signal.aborted) return;
    e.preventDefault();
    cm.open(treeFreeItems(!editable()), e.clientX, e.clientY, () => addFolder(), { target: e.target });
  }, { signal: ac.signal });
  const release = () => {
    if (!pressed) return;
    pressed = false;
    if (treeStale) render();
  };
  document.addEventListener('pointerdown', (e) => { pressed = menu.contains(e.target) && !!document.activeElement?.classList.contains('test-info-name'); }, { signal: ac.signal, capture: true });
  for (const type of ['pointerup', 'pointercancel', 'click']) document.addEventListener(type, () => { if (pressed) setTimeout(release, 0); }, { signal: ac.signal, capture: true });

  const editable = () => !ro && !!stand?.editable();
  const suite = () => stand?.suite ?? null;
  const testCell = () => (vs.open ? stand?.testOf(vs.open) ?? null : null);
  const curTest = () => (testCell()?.state === 'ready' ? testCell().test : null);
  const steps = () => curTest()?.steps ?? [];
  const runState = () => (vs.open ? ctx.testRun?.stateOf?.(prj, vs.open) ?? null : null);
  const locked = () => !editable() || testCell()?.state !== 'ready' || !!runState()?.locked;
  const saveVs = () => saveViewState(prj, slot, vs);
  const selKey = () => vs.key ?? 'root';
  const syncSel = () => { if (!vs.key && vs.open) vs.key = `t:${vs.open}`; vs.open = vs.key?.startsWith('t:') ? vs.key.slice(2) : null; };
  const testRunning = (id) => !!ctx.testRun?.stateOf?.(prj, id)?.locked;
  const folderRunning = (fid) => (suite()?.folders.find((f) => f.id === fid)?.tests ?? []).some((x) => testRunning(x.id));

  function bind() {
    stand?.release();
    stand = registry.acquire(prj);
    names = namesSource.of(prj);
    offs.splice(0).forEach((off) => off());
    offs.push(stand.subscribe(onStand), names.subscribe(onNames));
    const sub = ctx.testRun?.subscribe?.(render);
    if (sub) offs.push(sub);
    names.refresh();
  }
  function onStand() { render(); propsMaybe(); }
  function onNames() { render(); if (form && formStyle !== names.style) ctx.renderProps?.(); else propsMaybe(true); }

  const tabSig = { key: '' };
  function tabSpec() {
    const sc = suite();
    if (!sc) return null;
    const key = selKey();
    if (key === 'root') return { id: 'root', label: t('Tests'), icon: ROOT_ICON };
    if (key.startsWith('f:')) { const f = sc.folders.find((x) => `f:${x.id}` === key); return f ? { id: key, label: f.name, icon: 'folder', folder: true } : null; }
    const hit = vs.open ? findTest(sc, vs.open) : null;
    return hit ? { id: vs.open, label: hit.test.name || '', icon: 'playlist-check', running: !!runState()?.running } : null;
  }
  function drawTab() {
    const spec = tabSpec();
    const key = JSON.stringify(spec);
    if (key === tabSig.key) return;
    tabSig.key = key;
    tabBar?.destroy();
    tabBar = null;
    frame.tabs.replaceChildren();
    if (!spec) return;
    tabBar = createDiagTabBar(frame.tabs, { tabs: [{ id: spec.id, area: 'test', label: spec.label, icon: spec.icon, running: !!spec.running }], active: spec.id, ariaLabel: t('Test'), onActivate() {}, onClose() {}, onAdd: null });
    if (spec.folder) frame.tabs.querySelector('.split-tab > .mdi')?.classList.add('is-folder');
  }
  let tabBar = null;

  function render() {
    if (destroyed || !stand) return;
    const s = suite();
    syncSel();
    if (s && vs.open && !findTest(s, vs.open)) { vs.open = null; if (vs.key?.startsWith('t:')) vs.key = null; saveVs(); }
    if (s && vs.key?.startsWith('f:') && !s.folders.some((f) => `f:${f.id}` === vs.key)) { vs.key = null; saveVs(); }
    treeStale = pressed;
    if (!pressed) tree.update({ nodes: treeNodes(s), selected: selKey(), expanded: expandedOf(new Set(vs.closed), s) });
    if (vs.open && stand.testOf(vs.open) === null && s) stand.load(vs.open);
    const cell = testCell();
    drawTab();
    if (!vs.open && flow.ids().length) flow.clearSelection();
    let note = '';
    if (stand.status === 'loading') note = t('Wird geladen …');
    else if (stand.status === 'failed') note = t('Das Testtool konnte nicht geladen werden: {grund}', { grund: stand.error });
    else if (stand.unreadable) note = t('Das Testtool dieses Projekts ist nicht lesbar und wird nicht verändert.');
    else if (!vs.open) note = t('Kein Test geöffnet – links einen Test wählen oder anlegen.');
    else if (cell?.state === 'unreadable') note = t('Dieser Test ist nicht lesbar und wird nicht verändert.');
    else if (cell?.state === 'failed') note = t('Der Test konnte nicht geladen werden: {grund}', { grund: cell.error ?? '' });
    else if (cell?.state !== 'ready') note = t('Wird geladen …');
    flow.element.hidden = !!note;
    hintHost.replaceChildren(...(note ? [hint(note)] : []));
    if (!note) {
      const run = runState();
      flow.update({ steps: steps(), nameOf: names.nameOf, reasonOf: names.reasonOf, valueOf: names.readOf, infoOf: names.infoOf, run: run?.run ?? null, locked: locked(),
        onSend: canWrite() ? sendStep : null, sendable, sendBlocked: sendBlocked() });
      const want = vs.steps.filter((id) => steps().some((x) => x.id === id));
      if (want.join() !== flow.ids().join()) flow.select(want);
      const ids = flow.ids();
      if (ids.join() !== vs.steps.join()) { vs.steps = ids; saveVs(); }
    }
    drawTools();
    syncTools();
    if (form && form.ro !== locked() && !otherNameFocused()) propsChanged();
    patchInfo();
  }
  function drawTools() {
    const extra = ctx.testRun?.tools?.({ prj, testId: vs.open ?? null, slot }) ?? [];
    if (toolNodes.length === extra.length + 1 && toolNodes.slice(1).every((n, i) => n === extra[i])) return;
    toolNodes = [editTools, ...extra];
    frame.toolbar.replaceChildren(...toolNodes);
  }
  function canMove(dir, ids = flow.ids()) {
    const sel = new Set(ids);
    const list = steps();
    return list.some((x, i) => sel.has(x.id) && list[i + dir] && !sel.has(list[i + dir].id));
  }
  function syncTools() {
    const off = locked();
    const full = !curTest() || !canAddSteps(curTest());
    const none = flow.ids().length === 0;
    if (tools.add.disabled !== (off || full)) addMenu.update({ disabled: off || full });
    tools.del.disabled = off || none;
    tools.up.disabled = off || !canMove(-1);
    tools.down.disabled = off || !canMove(1);
  }

  function toggleFolders(list) {
    const closed = new Set(vs.closed);
    for (const n of list) { const id = n.key === 'root' ? 'root' : n.key.slice(2); if (closed.has(id)) closed.delete(id); else closed.add(id); }
    vs.closed = [...closed];
    saveVs();
    render();
  }
  function openTest(id) {
    if (vs.open !== id) { vs.open = id; vs.steps = []; }
    vs.key = `t:${id}`;
    saveVs();
    stand.load(id);
    render();
    propsChanged();
  }
  async function addFolder() {
    const id = await stand.addFolder(t('Neuer Ordner'));
    if (!id) return;
    vs.key = `f:${id}`;
    vs.open = null;
    vs.steps = [];
    saveVs();
    render();
    propsChanged();
  }
  async function addTest(folderKey) {
    const folder = folderKey.slice(2);
    const id = await stand.addTest(folder, t('Neuer Test'));
    if (!id) return;
    vs.closed = vs.closed.filter((x) => x !== folder);
    openTest(id);
  }
  async function duplicateTest(id) {
    const hit = editable() ? findTest(suite(), id) : null;
    if (!hit) return;
    const made = await stand.duplicateTest(id, copyName(hit.test.name, hit.folder.tests.map((x) => x.name), t));
    if (destroyed) return;
    if (made) openTest(made);
    else if (['unreadable', 'failed'].includes(stand.testOf(id)?.state)) ctx.setStatus(t('Der Test konnte nicht geladen werden.'), true);
  }
  function renameNode(n) {
    if (n.key !== selKey()) {
      if (n.key.startsWith('t:')) openTest(n.key.slice(2));
      else { vs.key = n.key; vs.open = null; vs.steps = []; saveVs(); render(); }
    }
    side = 'tree';
    if (ctx.P) { ctx.P.open = true; ctx.P.section = 'props'; ctx.P.opsShown = false; }
    propsChanged();
    if (info?.key !== n.key) return;
    info.input.focus();
    info.input.select();
  }
  async function removeNode(n) {
    const id = n.key.slice(2);
    if (n.key.startsWith('f:')) {
      const folder = suite().folders.find((f) => f.id === id);
      if (!folder) return;
      const count = folder.tests.length;
      if (count) {
        const text = tn(count, 'Ordner „{name}“ mit einem Test endgültig löschen?', 'Ordner „{name}“ mit {n} Tests endgültig löschen?', { name: folder.name });
        if (!(await ask(text, { title: t('Ordner löschen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Löschen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] }))) return;
      }
      await stand.removeFolder(id);
    } else {
      const found = findTest(suite(), id);
      if (!found) return;
      if (!(await ask(t('Test „{name}“ endgültig löschen?', { name: found.test.name }), { title: t('Test löschen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Löschen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] }))) return;
      await stand.removeTest(id);
    }
  }
  function treeAction(n, action) {
    const isTest = n.key.startsWith('t:');
    if (action === 'open') { if (isTest) openTest(n.key.slice(2)); return; }
    if (action === 'new-folder') { if (editable()) addFolder(); return; }
    if (isTest && action === 'duplicate') { duplicateTest(n.key.slice(2)); return; }
    if (isTest && action !== 'rename' && action !== 'remove') { ctx.testRun?.onMenu?.(prj, n.key.slice(2), action); return; }
    if (!editable()) return;
    if ((action === 'rename' || action === 'remove') && (isTest ? testRunning(n.key.slice(2)) : folderRunning(n.key.slice(2)))) return;
    if (action === 'new-test') addTest(n.key);
    else if (action === 'rename') renameNode(n);
    else if (action === 'remove') removeNode(n);
  }

  const edit = (fn, action, n = 1) => (vs.open ? stand.editTest(vs.open, fn, { action, n }) : Promise.resolve(false));
  async function insert(kind, target) {
    const test = curTest();
    if (locked() || !test || !canAddSteps(test)) return;
    const step = newStep(kind);
    if (!step) return;
    const p = edit((x) => insertSteps(x, [step], target), 'insert');
    flow.select([step.id]);
    await p;
  }
  function behindSelection() {
    const sel = new Set(flow.ids());
    const last = [...steps()].reverse().find((x) => sel.has(x.id));
    return last ? { after: last.id } : null;
  }
  const addStep = (kind) => insert(kind, behindSelection());

  function copyIds(ids, cut) {
    const set = new Set(ids);
    const picked = steps().filter((x) => set.has(x.id));
    if (!picked.length || (cut && locked())) return;
    clipboard.set(prj, { testId: vs.open, steps: structuredClone(picked), cut });
    if (picked.length === 1) {
      const name = picked[0].name || names.nameOf(picked[0]);
      ctx.setStatus(cut ? t('„{name}“ ausgeschnitten.', { name }) : t('„{name}“ kopiert.', { name }));
    } else ctx.setStatus(cut ? t('{n} Elemente ausgeschnitten.', { n: picked.length }) : t('{n} Elemente kopiert.', { n: picked.length }));
  }
  function canPaste() {
    const clip = clipboard.get(prj);
    const test = curTest();
    if (!clip || locked() || !test || (clip.cut && testRunning(clip.testId))) return false;
    const moved = clip.cut && clip.testId === vs.open ? clip.steps.filter((c) => test.steps.some((x) => x.id === c.id)).length : 0;
    return test.steps.length + clip.steps.length - moved <= STEPS_MAX;
  }
  function place(made, apply, action = 'insert', n = made.length) {
    const p = edit(apply, action, n);
    flow.select(made.map((x) => x.id));
    flow.focus();
    return p;
  }
  async function paste() {
    if (!canPaste()) return;
    const clip = clipboard.get(prj);
    const to = vs.open;
    const elsewhere = clip.cut && clip.testId !== to;
    let origin = clip.cut ? stand.testOf(clip.testId) : null;
    if (elsewhere && origin?.state !== 'ready' && findTest(suite(), clip.testId)) {
      origin = await stand.loadedTest(clip.testId);
      if (destroyed || vs.open !== to || !canPaste() || clipboard.get(prj) !== clip) return;
    }
    const now = new Map((origin?.test?.steps ?? []).map((x) => [x.id, x]));
    const source = clip.steps.map((x) => now.get(x.id) ?? x);
    const old = source.map((x) => x.id);
    const made = copySteps(source, steps());
    const target = behindSelection();
    if (clip.cut) clipboard.delete(prj);
    const action = clip.cut ? 'move' : 'insert';
    const added = place(made, (x) => { const next = insertSteps(x, made, target); return clip.cut && !elsewhere ? removeSteps(next, old) : next; }, action);
    const removed = elsewhere && origin?.state === 'ready' ? stand.editTest(clip.testId, (x) => removeSteps(x, old), { action: 'move', n: old.length }) : null;
    const ok = (await Promise.all([removed ?? true, added])).every(Boolean);
    if (!ok && clip.cut && !clipboard.has(prj)) clipboard.set(prj, clip);
  }
  function duplicateIds(ids) {
    const test = curTest();
    const set = new Set(ids);
    const picked = steps().filter((x) => set.has(x.id));
    if (locked() || !test || !picked.length || !canAddSteps(test, picked.length)) return;
    const made = copySteps(picked, test.steps);
    place(made, (x) => insertSteps(x, made, { after: picked.at(-1).id }), 'duplicate');
  }
  function deleteIds(ids) {
    if (locked() || !ids.length) return;
    edit((test) => removeSteps(test, ids), 'remove', ids.length);
    flow.clearSelection();
    propsChanged();
  }
  const deleteSelected = () => deleteIds(flow.ids());
  function moveBy(delta) {
    if (locked()) return;
    edit((test) => moveStepsBy(test, flow.ids(), delta), 'move', flow.ids().length);
    flow.focus();
  }
  function stepMenu({ id, ids, x, y, event }) {
    const off = locked();
    const full = !curTest() || !canAddSteps(curTest());
    const noPaste = !canPaste();
    if (id === null) { cm.open(flowFreeItems({ off, full, noPaste }), x, y, (a) => { if (a === 'paste') paste(); else addStep(a.split(':')[1]); }, { target: event.target }); return; }
    const typed = ids.map(stepOf).filter((s) => GA_STEP_KINDS.includes(s?.kind));
    const sameKind = typed.length && typed.every((s) => s.kind === typed[0].kind) ? typed[0].kind : null;
    cm.open(stepItems({ off, full, noPaste, noUp: !canMove(-1, ids), noDown: !canMove(1, ids), noRename: ids.length !== 1, noType: !typed.length, sameKind }), x, y, (a) => {
      const [verb, kind] = a.split(':');
      if (verb === 'above') insert(kind, { before: id });
      else if (verb === 'below') insert(kind, { after: id });
      else if (verb === 'up') moveBy(-1);
      else if (verb === 'down') moveBy(1);
      else if (verb === 'rename') focusName(id);
      else if (verb === 'type') changeKind(ids, kind);
      else if (verb === 'remove') deleteIds(ids);
      else if (verb === 'cut') copyIds(ids, true);
      else if (verb === 'copy') copyIds(ids, false);
      else if (verb === 'paste') paste();
      else if (verb === 'duplicate') duplicateIds(ids);
    }, { target: event.target });
  }

  const canWrite = () => !ro && !!ctx.diagnostics?.writeValues;
  const sendBlocked = () => { const run = runState(); return !!(run?.running || run?.blocked); };
  const sendable = (step) => validateStep(step).length === 0;
  async function sendStep({ id }) {
    const step = stepOf(id);
    if (!canWrite() || sendBlocked() || step?.kind !== KIND.send || !sendable(step)) return false;
    return (await ctx.diagnostics.writeValues(prj, [step.ga], { data: stepData(step) })) === 1;
  }

  const propsChanged = () => ctx.renderProps?.();
  function setGa(id, ga) {
    const step = resolved(stepOf(id));
    if (!step || !GA_STEP_KINDS.includes(step.kind) || locked() || !Number.isInteger(ga) || ga === step.ga) return;
    rememberGa(prj, ga);
    const patch = stepChanges(names, step, gaPatch(names, step, ga));
    edit((test) => updateStep(test, id, patch), 'ga');
  }
  function dropSources({ on, target = null, dataTransfer, x, y }) {
    if (locked()) return;
    names.refresh();
    const gas = droppedGas(dataTransfer, { gas: names.gas, model: ctx.projectModel?.(prj) ?? null, prj });
    if (!gas.length) {
      if (isComDrag(dataTransfer)) ctx.setStatus(t('Die gezogenen Kommunikationsobjekte haben keine Gruppenadresse.'), true);
      return;
    }
    if (on) {
      if (gas.length === 1) { setGa(on, gas[0]); flow.select([on]); } else spreadGas(on, gas);
      takeOver();
      return;
    }
    if (!fits(gas.length)) return;
    const to = vs.open;
    cm.open(dropKindItems(tn(gas.length, '1 Gruppenadresse einfügen als', '{n} Gruppenadressen einfügen als')), x, y, (kind) => insertGas(to, kind, gas, target), { extras: false });
  }
  function takeOver() {
    side = 'flow';
    if (flow.element.contains(document.activeElement)) document.activeElement.blur();
    flow.focus();
    propsChanged();
  }
  function fits(n) {
    const test = curTest();
    if (!test) return false;
    if (canAddSteps(test, n)) return true;
    ctx.setStatus(t('Ein Test hat höchstens {max} Elemente.', { max: STEPS_MAX }), true);
    return false;
  }
  function insertGas(testId, kind, gas, target) {
    if (destroyed || locked() || vs.open !== testId || !fits(gas.length)) return;
    const made = copySteps(gas.map(() => newStep(kind)), steps()).map((step, i) => stepWithGa(names, step, gas[i]));
    for (const ga of gas) rememberGa(prj, ga);
    side = 'flow';
    place(made, (test) => insertSteps(test, made, target), 'insert');
    propsChanged();
  }
  function spreadGas(id, gas) {
    const step = stepOf(id);
    if (!step || !GA_STEP_KINDS.includes(step.kind) || !fits(gas.length - 1)) return;
    const base = resolved(step);
    const first = stepWithGa(names, base, gas[0]);
    const copies = copySteps(gas.slice(1).map(() => base), steps()).map((copy, i) => stepWithGa(names, copy, gas[i + 1]));
    for (const ga of gas) rememberGa(prj, ga);
    side = 'flow';
    place([first, ...copies], (test) => insertSteps({ ...test, steps: test.steps.map((s) => (s.id === id ? first : s)) }, copies, { after: id }), 'ga', gas.length);
    propsChanged();
  }
  function changeKind(ids, kind) {
    if (locked()) return;
    const set = new Set(ids);
    edit((test) => {
      let changed = false;
      const list = test.steps.map((s) => {
        let next = set.has(s.id) ? convertStep(s, kind) : s;
        if (next === s) return s;
        changed = true;
        if (s.kind === KIND.read && !next.dpt && Number.isInteger(next.ga)) next = { ...next, dpt: names.dptOf(next.ga) };
        return withDefaultValue(names, next);
      });
      return changed ? { ...test, steps: list } : test;
    }, 'type', typedCount(ids, kind));
    flow.focus();
    propsMaybe();
  }
  const typedCount = (ids, kind) => ids.filter((id) => GA_STEP_KINDS.includes(stepOf(id)?.kind) && stepOf(id).kind !== kind).length;
  const stepOf = (id) => steps().find((x) => x.id === id) ?? null;
  const resolved = (step) => (step ? resolveStep(step) : step);
  let side = 'flow';
  const treeSide = () => side === 'tree' || !vs.open;
  function nameIn(st, key) {
    const sc = st?.suite;
    if (!sc) return null;
    const id = key.slice(2);
    if (key.startsWith('f:')) return sc.folders.find((f) => f.id === id)?.name ?? null;
    return findTest(sc, id)?.test.name ?? null;
  }
  const nameLocked = (key) => !editable() || (key.startsWith('f:') ? folderRunning(key.slice(2)) : testRunning(key.slice(2)));
  function infoParts(key) {
    const s = suite();
    if (!s) return null;
    if (key.startsWith('f:')) {
      const f = s.folders.find((x) => `f:${x.id}` === key);
      return f ? { name: f.name, sections: [dsec(t('Ordner'), [[t('Tests'), String(f.tests.length)]])] } : null;
    }
    const id = key.slice(2);
    const hit = findTest(s, id);
    if (!hit) return null;
    let cell = stand.testOf(id);
    if (cell === null) { stand.load(id); cell = stand.testOf(id); }
    const base = [[t('Ordner'), hit.folder.name]];
    if (cell?.state !== 'ready') return { name: hit.test.name, sections: [dsec(t('Test'), base)] };
    const list = cell.test.steps;
    const per = KINDS.map((k) => [k, list.filter((x) => x.kind === k).length]).filter(([, n]) => n > 0);
    const odd = list.filter((x) => !KINDS.includes(x.kind)).length;
    if (odd) per.push(['', odd]);
    const sections = [dsec(t('Test'), [...base, [t('Elemente'), String(list.length)]]), per.length ? dsec(t('Elemente nach Art'), per.map(([k, n]) => [kindLabel(k, t), String(n)])) : null];
    return { name: hit.test.name, sections: sections.filter(Boolean) };
  }
  function nameField(key, name) {
    const st = stand;
    const id = `test-info-name-${slot}`;
    const input = el('input', 'project-input test-info-name', { id, type: 'text', value: name, spellcheck: 'false', ...NO_AUTOFILL });
    const ref = { key, stand: st, input, shown: name, root: null };
    input.readOnly = nameLocked(key);
    const show = (value) => { input.value = value; ref.shown = value; };
    const commit = () => {
      const cur = nameIn(st, key);
      if (cur === null) return;
      const next = input.value.trim();
      if (!next || next === cur || input.readOnly || !st.editable()) { show(cur); return; }
      show(next);
      if (key.startsWith('f:')) st.renameFolder(key.slice(2), next); else st.renameTest(key.slice(2), next);
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') commit(); else show(nameIn(st, key) ?? ref.shown);
    });
    ref.row = el('div', 'project-setting', {}, el('label', 'project-setting-label', { for: id, text: t('Name') }), input);
    return ref;
  }
  function treeInfo() {
    info = null;
    const s = suite();
    const key = selKey();
    if (!s) return emptyNote(t('Keine Details'));
    if (key === 'root') return el('div', 'details', {}, dsec(t('Testtool'), [[t('Ordner'), String(s.folders.length)], [t('Tests'), String(s.folders.reduce((n, f) => n + f.tests.length, 0))]]));
    const parts = infoParts(key);
    if (!parts) return emptyNote(t('Keine Details'));
    const ref = nameField(key, parts.name);
    ref.root = el('div', 'project-settings details test-info', {}, ref.row, ...parts.sections);
    info = ref;
    return ref.root;
  }
  function patchInfo() {
    const ref = info;
    if (!ref?.root.isConnected || ref.stand !== stand || ref.key !== selKey() || !treeSide()) return false;
    const parts = infoParts(ref.key);
    if (!parts) return false;
    while (ref.root.lastChild !== ref.row) ref.root.lastChild.remove();
    ref.root.append(...parts.sections);
    const off = nameLocked(ref.key);
    if (off || ref.input.value === ref.shown) ref.input.value = parts.name;
    ref.shown = parts.name;
    ref.input.readOnly = off;
    return true;
  }
  const otherNameFocused = () => { const a = document.activeElement; return !!a?.classList.contains('test-info-name') && a !== info?.input; };
  function infoRefresh() { if (!patchInfo() && !otherNameFocused()) propsChanged(); }
  const shownSteps = () => (treeSide() ? [] : flow.ids().map((id) => resolved(stepOf(id))).filter(Boolean));
  const keyOf = (list) => list.map((x) => x.id).join();
  function followRegion(region) {
    const next = region === 'tree' ? 'tree' : 'flow';
    if (next === side) return;
    const a = document.activeElement;
    if (a?.classList.contains('test-info-name')) a.blur();
    side = next;
    propsChanged();
  }
  function propsMaybe(force = false) {
    if (treeSide()) { infoRefresh(); return; }
    if (otherNameFocused()) return;
    const list = shownSteps();
    if (!form) { if (list.length) propsChanged(); return; }
    if (!list.length || keyOf(list) !== form.key || (force && formStyle !== names.style) || JSON.stringify(list) !== form.json) propsChanged();
  }
  function focusName(id) {
    if (flow.ids().join() !== id) flow.select([id]);
    if (ctx.P) ctx.P.open = true;
    propsChanged();
    document.querySelector('#props-body .test-form-name')?.focus();
  }

  const view = {
    region: followRegion,
    update({ project: next = prj, readonly: nextRo = ro } = {}) {
      if (destroyed) return;
      const changed = next !== prj;
      const roChanged = !!nextRo !== ro;
      ro = !!nextRo;
      if (changed) { prj = next; vs = readViewState(prj, slot); bind(); } else names?.refresh();
      render();
      if (changed || roChanged) propsChanged();
    },
    propsTabs: () => (treeSide() ? [['info', 'information-outline', t('Info')]] : [['settings', 'cog-outline', t('Einstellungen')]]),
    props() {
      form?.instance.destroy();
      form = null;
      if (treeSide()) return treeInfo();
      info = null;
      const list = shownSteps();
      if (!list.length) return emptyNote(t('Keine Details'));
      const ids = list.map((x) => x.id);
      form = { key: keyOf(list), json: JSON.stringify(list), instance: null, ro: locked() };
      formStyle = names.style;
      const onPatch = (patch) => {
        const bases = ids.map(stepOf);
        if (bases.some((x) => !x)) return;
        form.json = JSON.stringify(bases.map((x) => resolved({ ...x, ...patch })));
        edit((test) => ids.reduce((x, id) => updateStep(x, id, patch), test), 'update', ids.length);
      };
      form.instance = list.length === 1
        ? createStepForm({ step: list[0], names, project: prj, readonly: locked(), onPatch })
        : createMultiStepForm({ steps: list, names, readonly: locked(), onPatch });
      return form.instance.element;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      for (const off of offs.splice(0)) off();
      form?.instance.destroy();
      form = null;
      tabBar?.destroy();
      flow.destroy();
      tree.destroy();
      frame.destroy();
      cm.destroy();
      addMenu.destroy();
      stand?.release();
      menu.classList.remove('test-tree');
    },
  };

  bind();
  render();
  return view;
}
