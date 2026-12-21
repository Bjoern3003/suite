
import { removeFunctionRefsTo } from '../../../../shared/core/functions.js';
import { allGaIds, associationRows, convertGaStyle, DPT_RE, GA_LEVELS, GA_STYLES, gaLengths, gaLinkedBits, gaLinkedDpts, gaNumber, gaOf, gaSecurity, gaStyleOf, gaSubMax, gaSubtreeIds, gaText, nextFree, removeLinksTo, SECURITY, walkGa } from '../../../../shared/core/group-addresses.js';
import { FREE_NAMES, FreeError, freeFind, freeRoots, insertGa, insertRange, moveNode, removeNode, renumberGa, resizeRange, validAddress, validRangeNumbers } from '../../../../shared/core/group-free.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { gaLabel, LINK_TEXTS, mainTypeDiffers } from '../../../../shared/core/link-rules.js';
import { dptFitsBits } from '../../../../shared/core/dpt-spec.js';
import { tunnelsOf } from '../../../../shared/core/tunnels.js';
import { cleanParsed, gaAddressText, GA_IMPORT_TEXTS, planGaImport } from '../../../core/ga-import.js';
import { isId, NAME_MAX, newId, StoreError } from './base.js';
import { checkComment, checkName, checkText, INVALID_CHARS, KEEP, resetLoaded } from './checks.js';
import { late } from './ctx.js';
import { runInUnit } from './unit-scope.js';

const LENGTHS_MAX = 100;

export function createGroupAddresses(ctx) {
  const { associationModels, appSecure, autoGroupKeys, busInterfaceRefs, historyLabel, dptBitsOf, readProject, readProjectShared, requireSchemaFeature, saveProject } = late(ctx, 'associationModels', 'appSecure', 'autoGroupKeys', 'busInterfaceRefs', 'historyLabel', 'dptBitsOf', 'readProject', 'readProjectShared', 'requireSchemaFeature', 'saveProject');

  function getGroupAddresses(prj) { return readProject(prj).groupAddresses; }

  const ZERO_TEXT = N_('Die Gruppenadresse 0/0/0 ist nicht erlaubt.');
  const ZERO_TEXT_TWO = N_('Die Gruppenadresse 0/0 ist nicht erlaubt.');
  function findGaOr404(p, id) {
    if (!isId(id)) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    const found = gaOf(p.groupAddresses, id);
    if (!found) throw new StoreError(404, 'Gruppenadresse nicht gefunden.');
    return found;
  }
  function checkGaAddress(address, level, tree = null) {
    if (address === undefined) return undefined;
    const n = typeof address === 'string' && /^\d{1,4}$/.test(address) ? +address : address;
    const max = level === 'ga' ? gaSubMax(tree) : GA_LEVELS[level].max;
    const text = { main: N_('Ungültige Adresse der Hauptgruppe (0–{max}).'), middle: N_('Ungültige Adresse der Mittelgruppe (0–{max}).'),
      ga: N_('Ungültige Adresse der Gruppenadresse (0–{max}).') }[level];
    if (!Number.isInteger(n) || n < 0 || n > max) throw new StoreError(400, text, {}, { max });
    return n;
  }
  const BAD_DPT_SIZE = N_('Der Datentyp „{dpt}“ passt nicht zur Objektgröße der verknüpften Kommunikationsobjekte ({bits} Bit).');
  function requireDptFits(prj, p, id, dpt, current) {
    if (!dpt || dpt === current) return;
    const bits = gaLinkedBits(p, id, associationModels(prj));
    if (bits == null) return;
    const dptBits = dptBitsOf(prj);
    if (!dptFitsBits(dpt, bits, dptBits)) throw new StoreError(409, BAD_DPT_SIZE, { code: 'dptSize' }, { dpt, bits });
  }
  function requireMainConfirm(prj, p, id, dpt, current, mixedDpt) {
    if (mixedDpt !== undefined && typeof mixedDpt !== 'boolean') throw new StoreError(400, 'mixedDpt muss ja oder nein sein.');
    if (!dpt || dpt === current || mixedDpt === true) return;
    if (!mainTypeDiffers(dpt, gaLinkedDpts(p, id, associationModels(prj)))) return;
    const f = gaOf(p.groupAddresses, id);
    throw new StoreError(409, LINK_TEXTS.mixedMainTypes, { code: 'divergentMainType', gas: [id], gaTexts: [gaLabel(f.text, f.node.name)] });
  }
  function gaFields(level, { dpt, central, security }, p = null, current = undefined) {
    const f = {};
    if (dpt !== undefined) {
      if (dpt !== null && dpt !== '' && (typeof dpt !== 'string' || !DPT_RE.test(dpt))) throw new StoreError(400, 'Ungültiger Datentyp (z. B. DPST-1-1 oder DPT-5).');
      f.dpt = dpt ?? '';
    }
    if (central !== undefined) {
      if (typeof central !== 'boolean') throw new StoreError(400, 'Zentral muss ja oder nein sein.');
      f.central = central;
    }
    if (security !== undefined) {
      if (!SECURITY.includes(security)) throw new StoreError(400, 'Ungültige Sicherheit (erlaubt: {allowed}).', {}, { allowed: SECURITY.join(', ') });
      if (p && security !== (current ?? 'auto')) requireSchemaFeature(p, 'groupSecurity');
      f.security = security;
    }
    if (level === 'main' && ('dpt' in f || 'central' in f)) throw new StoreError(400, 'Eine Hauptgruppe hat keinen Datentyp und keine Zentralfunktion.');
    if (level === 'middle' && ('dpt' in f || 'central' in f)) throw new StoreError(400, 'Eine Mittelgruppe hat keinen Datentyp und keine Zentralfunktion.');
    return f;
  }
  function applyGaFields(node, { name, description, dpt, central, security, comment, unfiltered }, isGa = false) {
    if (comment !== undefined) node.comment = comment;
    if (unfiltered !== undefined) node.unfiltered = unfiltered;
    if (name !== undefined) node.name = name;
    if (description === '') delete node.description;
    else if (description !== undefined) node.description = description;
    if (dpt === '') delete node.dpt;
    else if (dpt !== undefined) node.dpt = dpt;
    if (central === false) delete node.central;
    else if (central === true) node.central = true;
    if (security !== undefined) {
      node.security = security;
      if (isGa && security === 'on') node.keyed = true;
      else if (isGa && security === 'off') delete node.keyed;
    }
  }
  const byAddress = (list) => list.sort((x, y) => x.address - y.address);
  const hasSubZero = (middle) => (middle.addresses ?? []).some((g) => g.address === 0);

  const requireSwitchableStyle = (tree) => {
    if (gaStyleOf(tree) === 'Free') throw new StoreError(409, 'Die freie Gruppenadressansicht lässt sich nicht wechseln.');
  };
  const requireFreeMapped = (tree) => {
    if (tree.unmapped) throw new StoreError(409, 'Projekt neu importieren, um die freie Gruppenadressansicht zu bearbeiten.', { code: 'reimport' });
  };
  const freeGuard = (fn) => {
    try { return fn(); } catch (e) {
      if (e instanceof FreeError) throw new StoreError(e.status, e.message, e.extra, e.params ?? undefined);
      throw e;
    }
  };
  const BAD_RANGE = N_('Ungültiger Adressbereich (Start und Ende 0–{max}, Start höchstens gleich Ende).');
  const BAD_FREE_ADDRESS = N_('Ungültige Adresse der Gruppenadresse (1–{max}).');
  const freeNumber = (v, valid, text) => {
    if (v === undefined) return undefined;
    const n = typeof v === 'string' && /^\d{1,5}$/.test(v) ? +v : v;
    if (!valid(n)) throw new StoreError(400, text, {}, { max: 65535 });
    return n;
  };
  const checkFreeNumbers = (start, end) => freeGuard(() => {
    const a = freeNumber(start, (n) => validRangeNumbers(n, 65535), BAD_RANGE);
    const b = freeNumber(end, (n) => validRangeNumbers(0, n), BAD_RANGE);
    return [a, b];
  });
  const freeRangeFields = ({ dpt, central, security }) => {
    if (dpt !== undefined || central !== undefined || security !== undefined) throw new StoreError(400, 'Ein Gruppenbereich hat keinen Datentyp, keine Zentralfunktion und keine Sicherheit.');
  };
  function addFreeNode(p, { parent = null, kind, name, start, end, address, description, dpt, central, security, comment, unfiltered } = {}, t) {
    const tree = p.groupAddresses;
    requireFreeMapped(tree);
    let holder = null;
    if (parent !== null && parent !== '') {
      const f = findGaOr404(p, parent);
      if (f.level !== 'range') throw new StoreError(400, 'Unter einer Gruppenadresse kann nichts angelegt werden.');
      holder = f.node;
    }
    const k = kind ?? (!holder || start !== undefined || end !== undefined ? 'range' : 'ga');
    if (k !== 'range' && k !== 'ga') throw new StoreError(400, 'Ungültige Art (erlaubt: range, ga).');
    const n = typeof name === 'string' && !name.trim() ? undefined : checkName(name, false);
    const desc = checkText(description);
    const node = { id: freshGaId(tree), name: n ?? t(FREE_NAMES[k]) };
    if (k === 'range') {
      freeRangeFields({ dpt, central, security });
      const [a, b] = checkFreeNumbers(start, end);
      if (a !== undefined) node.start = a;
      if (b !== undefined) node.end = b;
      applyGaFields(node, { description: desc, comment: checkComment(comment), unfiltered: checkUnfiltered(unfiltered) });
      freeGuard(() => insertRange(tree, holder, node));
    } else {
      const extra = gaFields('ga', { dpt, central, security }, p);
      const a = freeNumber(address, validAddress, BAD_FREE_ADDRESS);
      if (a !== undefined) node.address = a;
      applyGaFields(node, { description: desc, ...extra, comment: checkComment(comment), unfiltered: checkUnfiltered(unfiltered) }, true);
      freeGuard(() => insertGa(tree, holder, node));
    }
    saveProject(p);
    return node;
  }
  const freshGaId = (tree) => {
    const ids = allGaIds(tree);
    let id;
    do id = newId(); while (ids.has(id));
    return id;
  };
  const checkUnfiltered = (v) => {
    if (v !== undefined && typeof v !== 'boolean') throw new StoreError(400, 'Weiterleiten (Veraltet) muss ja oder nein sein.');
    return v;
  };

  function addGroupAddress(prj, input = {}, { t = KEEP } = {}) {
    const { parent = null, name, address, description, dpt, central, security } = input;
    const p = readProject(prj);
    const tree = p.groupAddresses;
    if (gaStyleOf(tree) === 'Free') return addFreeNode(p, input, t);
    const two = gaStyleOf(tree) === 'TwoLevel';
    let level, list, prefix;
    let anc = [];
    if (parent === null || parent === '') { level = 'main'; list = tree.mains; prefix = []; }
    else {
      const f = findGaOr404(p, parent);
      if (f.level === 'ga') throw new StoreError(400, 'Unter einer Gruppenadresse kann nichts angelegt werden.');
      anc = [f.node, f.main].filter((x, i, a) => x && a.indexOf(x) === i);
      if (two && f.level === 'main') {
        level = 'ga';
        list = f.node.addresses ??= [];
        prefix = [f.main.address];
      } else {
        level = f.level === 'main' ? 'middle' : 'ga';
        list = level === 'middle' ? f.node.middles : f.node.addresses;
        prefix = level === 'middle' ? [f.main.address] : [f.main.address, f.middle.address];
      }
    }
    const { defaultName } = GA_LEVELS[level];
    const max = level === 'ga' ? gaSubMax(tree) : GA_LEVELS[level].max;
    const n = typeof name === 'string' && !name.trim() ? undefined : checkName(name, false);
    const desc = checkText(description);
    const extra = gaFields(level, { dpt, central, security }, p);
    const zero = level === 'ga' && prefix[0] === 0 && (two || prefix[1] === 0);
    let a = checkGaAddress(address, level, tree);
    if (a === undefined) {
      a = nextFree(list, 0, max, zero ? (x) => x === 0 : undefined);
      if (a === null) {
        const text = { main: N_('Es sind bereits alle {n} Hauptgruppen angelegt.'), middle: N_('Hauptgruppe {address} hat keine freie Mittelgruppe mehr.'),
          ga: two ? N_('Hauptgruppe {address} hat keine freie Gruppenadresse mehr.') : N_('Mittelgruppe {address} hat keine freie Gruppenadresse mehr.') }[level];
        throw new StoreError(409, text, {}, { n: max + 1, address: gaText(...prefix) });
      }
    }
    if (zero && a === 0) throw new StoreError(400, two ? ZERO_TEXT_TWO : ZERO_TEXT);
    if (list.some((x) => x.address === a)) throw new StoreError(409, 'Adresse {address} ist schon vergeben.', {}, { address: gaText(...prefix, a) });
    const ids = allGaIds(tree);
    let id;
    do id = newId(); while (ids.has(id));
    const node = { id, address: a, name: n ?? t(defaultName) };
    applyGaFields(node, { description: desc, ...extra }, level === 'ga');
    if (level === 'ga' && !node.keyed && gaSecurity(node, anc) === 'on') node.keyed = true;
    if (level === 'main') { node.middles = []; if (two) node.addresses = []; }
    if (level === 'middle') node.addresses = [];
    list.push(node);
    byAddress(list);
    saveProject(p);
    return node;
  }

  function updateFreeNode(prj, p, id, { name, description, address, dpt, central, security, comment, unfiltered, start, end, parent, mixedDpt } = {}) {
    const tree = p.groupAddresses;
    requireFreeMapped(tree);
    findGaOr404(p, id);
    const found = freeFind(tree, id);
    const isGa = found.kind === 'ga';
    checkUnfiltered(unfiltered);
    if (!isGa) freeRangeFields({ dpt, central, security });
    else if (start !== undefined || end !== undefined) throw new StoreError(400, 'Start und Ende gibt es nur an Gruppenbereichen.');
    if (!isGa && address !== undefined) throw new StoreError(400, 'Die Adresse gibt es nur an Gruppenadressen – ein Gruppenbereich hat Start und Ende.');
    const f = { name: checkName(name, false), description: checkText(description), ...(isGa ? gaFields('ga', { dpt, central, security }, p, found.node.security) : {}), comment: checkComment(comment), unfiltered };
    if (isGa) { requireDptFits(prj, p, id, f.dpt, found.node.dpt); requireMainConfirm(prj, p, id, f.dpt, found.node.dpt, mixedDpt); }
    const [a, b] = checkFreeNumbers(start, end);
    const to = freeNumber(address, validAddress, BAD_FREE_ADDRESS);
    let target;
    if (parent !== undefined) {
      if (parent === null || parent === '') target = null;
      else {
        const tf = findGaOr404(p, parent);
        if (tf.level !== 'range') throw new StoreError(409, 'Ziel ist keine Gruppe – Gruppenadressen und Bereiche lassen sich nur in einen Gruppenbereich verschieben.');
        target = tf.node;
      }
    }
    let renumbered = false;
    freeGuard(() => {
      if (!isGa && (a !== undefined || b !== undefined)) {
        const s0 = a ?? found.node.start;
        const e0 = b ?? found.node.end;
        if (s0 !== found.node.start || e0 !== found.node.end) resizeRange(tree, found, s0, e0);
      }
      if (isGa && to !== undefined && to !== found.node.address) { renumberGa(tree, found, to); renumbered = true; }
      if (target !== undefined) {
        const r = moveNode(tree, freeFind(tree, id), target);
        if (r.moved && (isGa || r.shift)) renumbered = true;
      }
    });
    const secured = isGa && f.security !== undefined && (f.security ?? 'auto') !== (found.node.security ?? 'auto');
    applyGaFields(found.node, f, isGa);
    if (renumbered || secured) {
      const ids = new Set(gaSubtreeIds(found.node));
      for (const d of p.devices) if (Object.values(d.links ?? {}).some((l) => l.some((g) => ids.has(g)))) resetLoaded(d, 'groups');
    }
    saveProject(p);
    return found.node;
  }

  function updateGroupAddress(prj, id, input = {}) {
    const { name, description, address, dpt, central, security, comment, unfiltered, mixedDpt } = input;
    const p = readProject(prj);
    if (gaStyleOf(p.groupAddresses) === 'Free') return updateFreeNode(prj, p, id, input);
    if (input.parent !== undefined || input.start !== undefined || input.end !== undefined) throw new StoreError(400, 'Verschieben und Bereichsgrenzen gibt es nur in der freien Gruppenadressansicht.');
    const { level, node, main, middle } = findGaOr404(p, id);
    const two = gaStyleOf(p.groupAddresses) === 'TwoLevel';
    if (unfiltered !== undefined && typeof unfiltered !== 'boolean') throw new StoreError(400, 'Weiterleiten (Veraltet) muss ja oder nein sein.');
    const f = { name: checkName(name, false), description: checkText(description), ...gaFields(level, { dpt, central, security }, p, node.security), comment: checkComment(comment), unfiltered };
    if (level === 'ga') { requireDptFits(prj, p, id, f.dpt, node.dpt); requireMainConfirm(prj, p, id, f.dpt, node.dpt, mixedDpt); }
    const to = checkGaAddress(address, level, p.groupAddresses);
    let moved = false;
    const list = level === 'main' ? p.groupAddresses.mains : level === 'middle' ? main.middles : (middle ?? main).addresses;
    if (to !== undefined && to !== node.address) {
      const prefix = level === 'main' ? [] : level === 'middle' ? [main.address] : middle ? [main.address, middle.address] : [main.address];
      if (list.some((x) => x !== node && x.address === to)) throw new StoreError(409, 'Adresse {address} ist schon vergeben.', {}, { address: gaText(...prefix, to) });
      const zero = to === 0 && (
        level === 'ga' ? main.address === 0 && (!middle || middle.address === 0)
          : level === 'middle' ? main.address === 0 && hasSubZero(node)
            : (node.middles ?? []).some((mi) => mi.address === 0 && hasSubZero(mi)) || (two && hasSubZero(node)));
      if (zero) throw new StoreError(400, two ? ZERO_TEXT_TWO : ZERO_TEXT);
      node.address = to;
      byAddress(list);
      moved = true;
    }
    const secured = f.security !== undefined && (f.security ?? 'auto') !== (node.security ?? 'auto');
    applyGaFields(node, f, level === 'ga');
    if (moved || secured) {
      const ids = new Set(gaSubtreeIds(node));
      for (const d of p.devices) if (Object.values(d.links ?? {}).some((l) => l.some((g) => ids.has(g)))) resetLoaded(d, 'groups');
    }
    if (secured) {
      autoGroupKeys(prj, p, new Set(gaSubtreeIds(node)));
    }
    saveProject(p);
    return node;
  }

  const effectiveSecurity = (tree) => {
    const out = new Map();
    walkGa(tree, (n, level, main, middle) => { if (level === 'ga') out.set(n.id, gaSecurity(n, [middle, main].filter(Boolean))); });
    return out;
  };
  function setGroupAddressStyle(prj, style) {
    const p = readProject(prj);
    if (!GA_STYLES.includes(style) || style === 'Free') throw new StoreError(400, 'Ungültige Gruppenadressansicht (erlaubt: {allowed}).', {}, { allowed: 'ThreeLevel, TwoLevel' });
    requireSwitchableStyle(p.groupAddresses);
    if (gaStyleOf(p.groupAddresses) === style) return { style, dropped: 0 };
    const before = effectiveSecurity(p.groupAddresses);
    const { dropped } = convertGaStyle(p.groupAddresses, style, { newId });
    const after = effectiveSecurity(p.groupAddresses);
    const changed = new Set([...after].filter(([id, sec]) => before.get(id) !== sec).map(([id]) => id));
    if (changed.size) {
      for (const d of p.devices) if (Object.values(d.links ?? {}).some((l) => l.some((g) => changed.has(g)))) resetLoaded(d, 'groups');
      autoGroupKeys(prj, p, changed);
    }
    saveProject(p);
    return { style, dropped: dropped.length };
  }

  function removeGroupAddress(prj, id) {
    const p = readProject(prj);
    const free = gaStyleOf(p.groupAddresses) === 'Free';
    const found = findGaOr404(p, id);
    const { level, node, main, middle } = found;
    const list = free ? null : level === 'main' ? p.groupAddresses.mains : level === 'middle' ? main.middles : (middle ?? main).addresses;
    const removed = gaSubtreeIds(node);
    const before = new Map(p.devices.map((d) => [d, JSON.stringify(d.links ?? {})]));
    const links = removeLinksTo(p.devices, new Set(removed));
    for (const d of p.devices) if (before.get(d) !== JSON.stringify(d.links ?? {})) resetLoaded(d, 'groups');
    removeFunctionRefsTo(p.buildings, new Set(removed));
    if (free) removeNode(freeFind(p.groupAddresses, id));
    else list.splice(list.indexOf(node), 1);
    saveProject(p);
    return { removed, links: links.length };
  }

  function gaPlacement(p, found, parent) {
    const tree = p.groupAddresses;
    if (gaStyleOf(tree) === 'Free') throw new StoreError(409, 'In der freien Gruppenadressansicht lassen sich Gruppenadressen nicht kopieren oder verschieben.');
    const two = gaStyleOf(tree) === 'TwoLevel';
    const { level, node } = found;
    const none = parent === undefined || parent === null || parent === '';
    const bad = () => new StoreError(400, 'Hier kann dieses Element nicht eingefügt werden.');
    if (level === 'main') {
      if (!none) throw bad();
      const zero = (node.middles ?? []).some((mi) => mi.address === 0 && hasSubZero(mi)) || (two && hasSubZero(node));
      return { list: tree.mains, max: GA_LEVELS.main.max, forbidden: zero ? (x) => x === 0 : undefined, prefix: [], full: N_('Es sind bereits alle {n} Hauptgruppen angelegt.') };
    }
    if (none) throw bad();
    const f = findGaOr404(p, parent);
    if (level === 'middle') {
      if (two || f.level !== 'main') throw bad();
      return { list: f.node.middles, max: GA_LEVELS.middle.max, forbidden: f.node.address === 0 && hasSubZero(node) ? (x) => x === 0 : undefined, prefix: [f.node.address],
        full: N_('Hauptgruppe {address} hat keine freie Mittelgruppe mehr.') };
    }
    if (two ? f.level !== 'main' : f.level !== 'middle') throw bad();
    const holder = f.node;
    const mainAddr = f.main.address;
    const zero = mainAddr === 0 && (two || holder.address === 0);
    return { list: two ? (holder.addresses ??= []) : holder.addresses, max: gaSubMax(tree), forbidden: zero ? (x) => x === 0 : undefined,
      prefix: two ? [mainAddr] : [mainAddr, holder.address], full: two ? N_('Hauptgruppe {address} hat keine freie Gruppenadresse mehr.') : N_('Mittelgruppe {address} hat keine freie Gruppenadresse mehr.') };
  }
  function gaPick(pl, preferred) {
    if (preferred !== undefined && !pl.list.some((x) => x.address === preferred) && !pl.forbidden?.(preferred)) return preferred;
    const a = nextFree(pl.list, 0, pl.max, pl.forbidden);
    if (a === null) throw new StoreError(409, pl.full, {}, { n: pl.max + 1, address: gaText(...pl.prefix) });
    return a;
  }
  function cloneGaNode(node, tree) {
    const used = allGaIds(tree);
    const fresh = () => { let id; do id = newId(); while (used.has(id)); used.add(id); return id; };
    const walkClone = (n) => {
      const { ets: _e, keyed: _k, middles, addresses, ...rest } = n;
      const c = { ...structuredClone(rest), id: fresh() };
      if (middles) c.middles = middles.map(walkClone);
      if (addresses) c.addresses = addresses.map(walkClone);
      return c;
    };
    return walkClone(node);
  }
  function copyGroupAddress(prj, id, { parent, address } = {}) {
    const p = readProject(prj);
    const found = findGaOr404(p, id);
    const pl = gaPlacement(p, found, parent);
    const copy = cloneGaNode(found.node, p.groupAddresses);
    if (address !== undefined) {
      if (!Number.isInteger(address) || address < 0 || address > pl.max) throw new StoreError(400, N_('Ungültige Angaben.'));
      if (pl.forbidden?.(address)) throw new StoreError(409, gaStyleOf(p.groupAddresses) === 'TwoLevel' ? ZERO_TEXT_TWO : ZERO_TEXT);
      if (pl.list.some((x) => x.address === address)) throw new StoreError(409, 'Adresse {address} ist schon vergeben.', {}, { address: gaText(...pl.prefix, address) });
      copy.address = address;
    } else copy.address = gaPick(pl);
    pl.list.push(copy);
    byAddress(pl.list);
    const parentNode = parent ? findGaOr404(p, parent) : null;
    const mark = (n, inherited) => {
      const sec = inherited !== 'auto' ? inherited : n.security ?? 'auto';
      if (!n.middles && !n.addresses) { if (sec === 'on') n.keyed = true; return; }
      for (const c of [...(n.middles ?? []), ...(n.addresses ?? [])]) mark(c, sec === 'auto' ? 'auto' : sec);
    };
    mark(copy, parentNode ? gaSecurity(parentNode.node, [parentNode.middle, parentNode.main].filter(Boolean)) : 'auto');
    saveProject(p);
    return copy;
  }
  function moveGroupAddress(prj, id, { parent } = {}) {
    const p = readProject(prj);
    const found = findGaOr404(p, id);
    const pl = gaPlacement(p, found, parent);
    if (pl.list.includes(found.node)) return found.node;
    const from = found.level === 'main' ? p.groupAddresses.mains : found.level === 'middle' ? found.main.middles : (found.middle ?? found.main).addresses;
    const a = gaPick(pl, found.node.address);
    from.splice(from.indexOf(found.node), 1);
    found.node.address = a;
    pl.list.push(found.node);
    byAddress(pl.list);
    const ids = new Set(gaSubtreeIds(found.node));
    for (const d of p.devices) if (Object.values(d.links ?? {}).some((l) => l.some((g) => ids.has(g)))) resetLoaded(d, 'groups');
    autoGroupKeys(prj, p, ids);
    saveProject(p);
    return found.node;
  }

  function groupAddressAssociations(prj, id) {
    const p = readProjectShared(prj);
    if (findGaOr404(p, id).level !== 'ga') throw new StoreError(404, 'Gruppenadresse nicht gefunden.');
    const modelOf = associationModels(prj);
    p.devices.filter((d) => Object.values(d.links ?? {}).some((l) => Array.isArray(l) && l.includes(id))).sort((a, b) => String(a.pid).localeCompare(String(b.pid))).forEach((d) => modelOf(d));
    const rows = associationRows(p, id, modelOf);
    const tunnelBus = new Set(p.devices.flatMap((d) => tunnelsOf(d).filter((x) => x.bus).map((x) => `${d.id}:${x.bus}`)));
    for (const b of busInterfaceRefs(prj, p, new Set([id])).filter((x) => !tunnelBus.has(`${x.device}:${x.ref}`))) rows.push({ device: b.device, busInterface: b.name, ref: b.ref, send: false, gas: b.gas, visible: true });
    return rows;
  }

  function groupAddressLengths(prj, gas = undefined) {
    if (gas !== undefined && gas !== null) {
      if (!Array.isArray(gas) || !gas.length || gas.length > LENGTHS_MAX || !gas.every(isId)) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    }
    return runInUnit(ctx, prj, () => gaLengths(readProjectShared(prj), associationModels(prj), gas ?? null));
  }

  function groupAddressReferences(prj, id) {
    const p = readProject(prj);
    const ids = new Set((Array.isArray(id) ? id : [id]).flatMap((x) => gaSubtreeIds(findGaOr404(p, x).node)));
    return { busInterfaces: busInterfaceRefs(prj, p, ids).map(({ device, name, ref, ga }) => ({ device, name, ref, ga })) };
  }

  function planGroupAddressImport(prj, parsed) {
    const clean = cleanParsed(parsed);
    if (!clean) throw new StoreError(400, 'Ungültige Importdaten.');
    const p = readProjectShared(prj);
    const dptBits = dptBitsOf(prj);
    return planGaImport(p, clean, { modelOf: associationModels(prj), dptBits, secureApp: (d) => appSecure(prj, d) });
  }

  const IMPORT_MAX = 140_000;
  const IMPORT_FIELDS = ['name', 'description', 'dpt', 'central', 'unfiltered', 'security'];
  const BAD_IMPORT = N_('Ungültige Änderungen für den Import.');
  function importGroupAddresses(prj, body = {}) {
    const { ops, fileName } = body ?? {};
    if (!Array.isArray(ops) || !ops.length || ops.length > IMPORT_MAX) throw new StoreError(400, BAD_IMPORT);
    if (fileName !== undefined && fileName !== null && (typeof fileName !== 'string' || fileName.length > 255 || INVALID_CHARS.test(fileName))) throw new StoreError(400, BAD_IMPORT);
    const p = readProject(prj);
    const tree = p.groupAddresses;
    const style = gaStyleOf(tree);
    const free = style === 'Free';
    const two = style === 'TwoLevel';
    if (free) requireFreeMapped(tree);
    const bad = () => new StoreError(400, BAD_IMPORT);
    const taken = new Set();
    walkGa(tree, (n, level, main, middle) => { if (level === 'ga') taken.add(free ? Number(n.address) : gaNumber(main, middle, n)); });
    const ids = allGaIds(tree);
    const fresh = () => { let id; do id = newId(); while (ids.has(id)); ids.add(id); return id; };
    const nameOf = (v, allowEmpty) => {
      if (typeof v !== 'string' || v.length > NAME_MAX || INVALID_CHARS.test(v) || (!allowEmpty && v === '')) throw bad();
      return v;
    };
    const fieldsOf = (src, { isNew = false, current } = {}) => {
      if (Object.keys(src).some((k) => !IMPORT_FIELDS.includes(k))) throw bad();
      const { name, description, dpt, central, unfiltered, security } = src;
      if (description === '' || dpt === '' || dpt === null) throw bad();
      if (unfiltered !== undefined && typeof unfiltered !== 'boolean') throw bad();
      return { ...(name !== undefined && { name: nameOf(name, isNew) }), description: checkText(description), ...gaFields('ga', { dpt, central, security }, p, current), unfiltered };
    };
    const missing = (address) => new StoreError(409, 'Die Gruppe {address} fehlt.', { code: 'groupMissing' }, { address });
    const takenError = (address) => new StoreError(409, 'Adresse {address} ist schon vergeben.', { code: 'taken' }, { address });
    const rangeChain = (n) => {
      const chain = [];
      let list = freeRoots(tree);
      for (;;) {
        const r = list.find((x) => n >= Number(x.start) && n <= Number(x.end));
        if (!r) return chain;
        chain.push(r);
        list = (r.ranges ?? []).filter(Boolean);
      }
    };
    const secured = new Set();
    const result = { groups: 0, renamed: 0, added: 0, updated: 0 };
    ops.forEach((o, index) => {
      try {
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw bad();
        if (o.op === 'addGroup') {
          if (free || !Number.isInteger(o.main) || o.main < 0 || o.main > GA_LEVELS.main.max) throw bad();
          const name = nameOf(o.name ?? '', true);
          const main = tree.mains.find((m) => m.address === o.main);
          if (o.middle === undefined) {
            if (main) throw takenError(gaText(o.main));
            tree.mains.push({ id: fresh(), address: o.main, name, middles: [], ...(two && { addresses: [] }) });
            byAddress(tree.mains);
          } else {
            if (two || !Number.isInteger(o.middle) || o.middle < 0 || o.middle > GA_LEVELS.middle.max) throw bad();
            if (!main) throw missing(gaText(o.main));
            main.middles ??= [];
            if (main.middles.some((mi) => mi.address === o.middle)) throw takenError(gaText(o.main, o.middle));
            main.middles.push({ id: fresh(), address: o.middle, name, addresses: [] });
            byAddress(main.middles);
          }
          result.groups++;
        } else if (o.op === 'renameGroup') {
          const f = findGaOr404(p, o.id);
          if (f.level === 'ga') throw bad();
          f.node.name = nameOf(o.name, false);
          result.renamed++;
        } else if (o.op === 'addGa') {
          const n = o.address;
          if (!Number.isInteger(n) || n < 0 || n > 65535) throw bad();
          const text = gaAddressText(n, style);
          if (n === 0) throw new StoreError(400, two ? ZERO_TEXT_TWO : ZERO_TEXT);
          if (taken.has(n)) throw takenError(text);
          const { op: _op, address: _a, ...src } = o;
          const node = { id: fresh(), address: 0, name: '' };
          const f = fieldsOf({ name: '', ...src }, { isNew: true });
          let anc;
          if (free) {
            const chain = rangeChain(n);
            if (!chain.length) throw new StoreError(409, GA_IMPORT_TEXTS.noRange, { code: 'noRange' }, { address: text });
            node.address = n;
            applyGaFields(node, f, true);
            freeGuard(() => insertGa(tree, chain.at(-1), node));
            anc = [...chain].reverse();
          } else {
            const main = tree.mains.find((m) => m.address === n >> 11);
            const middle = two ? null : main?.middles?.find((mi) => mi.address === ((n >> 8) & 7));
            if (!main || (!two && !middle)) throw missing(two ? gaText(n >> 11) : gaText(n >> 11, (n >> 8) & 7));
            node.address = two ? n & 2047 : n & 255;
            applyGaFields(node, f, true);
            const holder = two ? main : middle;
            (holder.addresses ??= []).push(node);
            byAddress(holder.addresses);
            anc = [middle, main].filter(Boolean);
          }
          if (!node.keyed && gaSecurity(node, anc) === 'on') node.keyed = true;
          taken.add(n);
          result.added++;
        } else if (o.op === 'updateGa') {
          const f = findGaOr404(p, o.id);
          if (f.level !== 'ga' || !o.set || typeof o.set !== 'object' || Array.isArray(o.set)) throw bad();
          const number = free ? Number(f.node.address) : gaNumber(f.main, f.middle, f.node);
          if (number !== o.address) throw new StoreError(409, 'Die Gruppenadresse {address} hat sich inzwischen geändert – bitte den Import neu prüfen.', { code: 'stale' }, { address: gaAddressText(number, style) });
          const fields = fieldsOf(o.set, { current: f.node.security });
          if (fields.security !== undefined && fields.security !== (f.node.security ?? 'auto')) secured.add(f.node.id);
          applyGaFields(f.node, fields, true);
          result.updated++;
        } else throw bad();
      } catch (e) {
        if (e instanceof StoreError) throw new StoreError(e.status, e.text, { ...e.extra, index }, e.params);
        throw e;
      }
    });
    if (secured.size) {
      for (const d of p.devices) if (Object.values(d.links ?? {}).some((l) => l.some((g) => secured.has(g)))) resetLoaded(d, 'groups');
      autoGroupKeys(prj, p, secured);
    }
    historyLabel(prj, typeof fileName === 'string' && fileName
      ? { key: N_('Gruppenadressen aus {datei} importiert'), params: { datei: fileName } }
      : { key: N_('Gruppenadressen importiert'), params: {} });
    saveProject(p);
    return result;
  }

  return { addGroupAddress, copyGroupAddress, findGaOr404, gaFields, getGroupAddresses, groupAddressAssociations, groupAddressLengths, groupAddressReferences, importGroupAddresses, moveGroupAddress, planGroupAddressImport, removeGroupAddress, setGroupAddressStyle, updateGroupAddress };
}
