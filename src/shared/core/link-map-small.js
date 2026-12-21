import { dptInfo, dptParse } from './dpt-spec.js';
import { dptsOf, mapBits } from './link-map-fit.js';
import { tokenize } from './link-map-text.js';
import { LOGIC } from './link-map-rest.js';
import { namesAgree } from './link-map-score.js';

export const SMALL_MAX = 12;
const SMALL_CHANNELS = 4;
const SMALL_TARGETS = 2;
const PLACEHOLDER = /\{\d+\}/;

const STANDARD = new Set(['switch', 'dim', 'dimRel', 'value', 'position', 'upDown', 'step', 'setpoint', 'measure', 'actuating', 'mode',
  'status', 'temperature', 'power', 'color', 'colorTemp']);
const standard = (s) => {
  const fn = (s.el.texts ?? []).at(-1) ?? '';
  return !(s.el.texts ?? []).some((x) => LOGIC.test(x)) && tokenize(fn).some((x) => STANDARD.has(x.c) || STANDARD.has(x.c2));
};

function typeKey(el) {
  const mains = [...new Set(dptsOf(el.dpt).map((d) => dptInfo(d)?.main).filter((m) => m != null))];
  if (mains.length === 1) return `m${mains[0]}`;
  const bits = mapBits(el);
  return bits ? `b${bits}` : null;
}
const stateDpt = (el) => dptsOf(el.dpt).some((d) => /state|status/i.test(dptInfo(d)?.name ?? ''));

const sendOnly = (el) => !!((el.flags?.t || el.flags?.r) && !el.flags?.w);
function sourceRoles(S, is) {
  const role = new Map();
  const explicit = (i) => S[i].status >= 0.75 || stateDpt(S[i].el);
  const all = [...S.keys()];
  role.sure = new Set(is.filter((i) => explicit(i) || all.some((k) => k !== i && explicit(k) && S[k].channel === S[i].channel && typeKey(S[k].el) === typeKey(S[i].el))));
  for (const i of is) {
    if (explicit(i)) { role.set(i, 'st'); continue; }
    const f = S[i].el.flags ?? {};
    const key = typeKey(S[i].el);
    const sender = all.some((k) => k !== i && S[k].channel === S[i].channel && typeKey(S[k].el) === key && sendOnly(S[k].el) && !explicit(k));
    role.set(i, f.w && f.t && sender ? 'st' : 'cmd');
  }
  return role;
}

function targetRoles(T, js) {
  const role = new Map();
  const weak = new Set();
  const own = (j) => T[j].toks.filter((x) => !x.ctx && !x.base);
  const derived = (j, k) => {
    const wj = new Set(own(j).map((x) => x.t));
    const extra = own(k).filter((x) => !wj.has(x.t));
    return extra.length > 0 && own(k).length > wj.size && [...wj].every((w) => own(k).some((x) => x.t === w)) && extra.every((x) => !x.c || x.c === 'status');
  };
  for (const j of js) if (T[j].status >= 1 || stateDpt(T[j].el)) role.set(j, 'st');
  for (const j of js) {
    if (role.has(j)) continue;
    const key = typeKey(T[j].el);
    const peers = js.filter((k) => k !== j && (typeKey(T[k].el) === key || !key || !typeKey(T[k].el)));
    const sub = peers.some((k) => derived(j, k));
    const sup = peers.some((k) => derived(k, j));
    if (sub && !sup) { role.set(j, 'cmd'); weak.add(j); } else if (sup && !sub) { role.set(j, 'st'); weak.add(j); }
  }
  return { role, weak };
}

const sensorChannel = (S, i) => S.some((s) => s.channel === S[i].channel && s.el.flags?.t && s.status < 0.75 && !stateDpt(s.el));
function fits(S, T, M, i, j, rs, rt) {
  if (M.fit(i, j) === 'bad' || (!sensorChannel(S, i) && !namesAgree(S[i], T[j], true))) return false;
  const [a, b] = [typeKey(S[i].el), typeKey(T[j].el)];
  if (a && b && a !== b && !(b.startsWith('b') && mapBits(S[i].el) === mapBits(T[j].el))) return false;
  return !rt.has(j) || rt.get(j) === rs.get(i);
}

const STEM_SIBLINGS = 2;
const upDownDpt = (el) => dptsOf(el.dpt).map(dptParse).some((x) => x[0] === 1 && x[1] === 8);
const mainConcept = (el) => (upDownDpt(el) ? 'upDown' : 'switch');
function blockStem(T, block) {
  const words = (j) => T[j].toks.filter((x) => !x.ctx && !x.base);
  const lists = block.map((j) => words(j).map((x) => x.t));
  if (lists.length < STEM_SIBLINGS + 1) return null;
  let n = 0;
  while (lists.every((w) => n < w.length && w[n] === lists[0][n])) n++;
  if (!n) return null;
  const stems = block.filter((j) => {
    if (mapBits(T[j].el) !== 1 && mapBits(T[j].el) != null) return false;
    const w = words(j);
    const extra = w.slice(n);
    return extra.length === 0 || (extra.length === 1 && (extra[0].c === mainConcept(T[j].el) || extra[0].c2 === mainConcept(T[j].el)));
  });
  if (stems.length !== 1 || block.filter((j) => words(j).length > n).length < STEM_SIBLINGS) return null;
  return stems[0];
}
function stemSource(S, T, j, ch, ok) {
  const el = T[j].el;
  const cmds = [...S.keys()].filter((i) => S[i].channel === S[ch].channel && !(S[i].status >= 0.75) && !stateDpt(S[i].el) && mapBits(S[i].el) === 1);
  const dpts = dptsOf(el.dpt);
  if (dpts.length) {
    const same = cmds.filter((i) => dptsOf(S[i].el.dpt).some((d) => dpts.includes(d)));
    return same.length === 1 && ok(same[0]) ? [same[0], 'dpt'] : null;
  }
  const main = mainConcept(el);
  const named = cmds.filter((i) => tokenize((S[i].el.texts ?? []).at(-1) ?? '').some((x) => x.c === main || x.c2 === main));
  return named.length === 1 && ok(named[0]) ? [named[0], 'reihenfolge'] : null;
}

function solveUnit(S, T, M, is, js, unsure, block = js, result = []) {
  const out = [];
  const rs = sourceRoles(S, is);
  const { role: rt, weak } = targetRoles(T, js);
  const fs = new Set(is);
  const ft = new Set(js);
  const stem = blockStem(T, block);
  if (stem != null && ft.has(stem)) {
    const hit = is.length ? stemSource(S, T, stem, is[0], (i) => is.includes(i) && rs.get(i) === 'cmd') : null;
    if (hit && fits(S, T, M, hit[0], stem, rs, rt)) {
      out.push([hit[0], stem, unsure ? 'reihenfolge' : hit[1]]);
      fs.delete(hit[0]);
      ft.delete(stem);
    }
  } else if (stem != null && !unsure) {
    const had = result.find((r) => r.j === stem && (r.basis === 'rest' || r.basis === 'reihenfolge'));
    const hit = had && stemSource(S, T, stem, had.i, (i) => i === had.i);
    if (hit && hit[1] === 'dpt') out.push([had.i, stem, 'dpt']);
  }
  const basis = (i, j) => (unsure || weak.has(j) ? 'reihenfolge' : M.fit(i, j) === 'same' ? 'dpt' : 'rest');
  for (let changed = true; changed;) {
    changed = false;
    const cand = new Map([...fs].map((i) => [i, [...ft].filter((j) => fits(S, T, M, i, j, rs, rt))]));
    const narrow = (i) => {
      const c = cand.get(i);
      if (c.length <= 1) return c;
      const withText = c.filter((j) => M.score(i, j) > 0);
      return withText.length === 1 ? withText : c;
    };
    for (const i of fs) {
      const c = narrow(i);
      if (c.length !== 1) continue;
      const j = c[0];
      if ([...fs].some((k) => k !== i && narrow(k).length === 1 && narrow(k)[0] === j)) continue;
      if ([...fs].some((k) => k !== i && cand.get(k).includes(j) && cand.get(k).length === 1)) continue;
      out.push([i, j, basis(i, j)]);
      fs.delete(i);
      ft.delete(j);
      changed = true;
      break;
    }
  }
  const groups = new Map();
  const add = (side, k, key) => { if (!groups.has(key)) groups.set(key, { s: [], t: [] }); groups.get(key)[side].push(k); };
  for (const i of fs) add('s', i, `${typeKey(S[i].el)}|${rs.get(i)}`);
  for (const j of ft) add('t', j, `${typeKey(T[j].el)}|${rt.get(j) ?? '?'}`);
  for (const [key, g] of [...groups]) {
    if (!key.endsWith('|?') || g.s.length) continue;
    const tk = key.slice(0, -2);
    const homes = [...groups.keys()].filter((k) => k.startsWith(`${tk}|`) && !k.endsWith('|?'));
    const withSources = homes.filter((k) => groups.get(k).s.length);
    if (withSources.length === 1) { groups.get(withSources[0]).t.push(...g.t); groups.delete(key); }
    else if (withSources.length === 2) {
      const [cmd, st] = ['cmd', 'st'].map((r) => groups.get(`${tk}|${r}`));
      const tj = [...g.t].sort((a, b) => byAddress(T[a].el, T[b].el));
      if (cmd && st && [...cmd.s, ...st.s].every((i) => rs.sure.has(i)) && tj.length === cmd.s.length + st.s.length && sameGroup(T, tj) && close(T, tj)) { cmd.t.push(...tj.slice(0, cmd.s.length)); st.t.push(...tj.slice(cmd.s.length)); groups.delete(key); }
    }
  }
  for (const g of groups.values()) {
    if (!g.s.length || g.s.length !== g.t.length) continue;
    if (g.s.length > 1 && !(serialSeries(S, g.s) && serialSeries(T, g.t))) continue;
    const si = [...g.s].sort((a, b) => (S[a].el.number ?? 0) - (S[b].el.number ?? 0));
    const tj = [...g.t].sort((a, b) => byAddress(T[a].el, T[b].el));
    if (si.some((i, k) => !fits(S, T, M, i, tj[k], rs, rt))) continue;
    si.forEach((i, k) => out.push([i, tj[k], 'reihenfolge']));
  }
  return out;
}

const SERIAL = /^(\d+|[a-z])$/;
function serialSeries(S, is) {
  return serialWords(is.map((i) => S[i].toks.filter((x) => !x.ctx && !x.base).map((x) => x.t)));
}
const serialTexts = (texts) => serialWords(texts.map((x) => tokenize(x).map((t) => t.t)));
function serialWords(parts) {
  const pat = new Set(parts.map((w) => w.filter((t) => !SERIAL.test(t)).join(' ')));
  const ids = parts.map((w) => w.filter((t) => SERIAL.test(t)).join(' '));
  return pat.size === 1 && ids.every(Boolean) && new Set(ids).size === ids.length;
}

const addressKey = (el) => String(el.address ?? '').split(/[/.]/).map(Number);
function byAddress(a, b) {
  const [x, y] = [addressKey(a), addressKey(b)];
  for (let k = 0; k < Math.max(x.length, y.length); k++) if ((x[k] ?? 0) !== (y[k] ?? 0)) return (x[k] ?? 0) - (y[k] ?? 0);
  return 0;
}
const sameGroup = (T, js) => new Set(js.map((j) => addressKey(T[j].el).slice(0, -1).join('/'))).size === 1;
const CLOSE_GAP = 10;
const close = (T, js) => js.map((j) => addressKey(T[j].el).at(-1)).sort((a, b) => a - b).every((v, k, a) => !k || v - a[k - 1] <= CLOSE_GAP);
const minNumber = (S, is) => Math.min(...is.map((i) => S[i].el.number ?? 0));
const minAddress = (T, js) => js.map((j) => T[j].el).sort(byAddress)[0];
const signature = (keys) => keys.sort().join(',');

export function smallPairs(S, T, M, freeS, freeT, result) {
  if (S.length < 2 || S.length > SMALL_MAX || T.length > SMALL_TARGETS * S.length) return [];
  if (S.some((s) => (s.el.texts ?? []).some((x) => PLACEHOLDER.test(x)))) return [];
  const channels = new Map();
  for (const i of S.keys()) channels.set(S[i].channel, [...(channels.get(S[i].channel) ?? []), i]);
  if (channels.size > SMALL_CHANNELS) return [];
  for (const [g, is] of [...channels]) if (!is.every((i) => standard(S[i]))) channels.delete(g);
  if (!channels.size) return [];
  const blocks = new Map();
  for (const j of T.keys()) blocks.set(T[j].channel, [...(blocks.get(T[j].channel) ?? []), j]);
  const out = [];
  if (channels.size === 1 && S.every((s) => standard(s))) return solveUnit(S, T, M, [...freeS], [...freeT], false, [...T.keys()], result);
  if (channels.size === 1) return [];
  const blockOf = new Map();
  for (const [g, is] of channels) {
    const hs = new Set(result.filter((r) => is.includes(r.i)).map((r) => T[r.j].channel));
    if (hs.size === 1) blockOf.set(g, [...hs][0]);
  }
  const usedBlocks = new Set(blockOf.values());
  if (usedBlocks.size !== blockOf.size) return [];
  for (const [g, h] of blockOf) {
    const is = channels.get(g).filter((i) => freeS.has(i));
    const js = blocks.get(h).filter((j) => freeT.has(j));
    if (is.length && js.length) out.push(...solveUnit(S, T, M, is, js, false, blocks.get(h), result));
  }
  const openCh = [...channels].filter(([g, is]) => !blockOf.has(g) && is.every((i) => freeS.has(i)));
  const openBl = [...blocks].filter(([h, js]) => !usedBlocks.has(h) && js.every((j) => freeT.has(j)));
  const serialChannels = serialTexts(openCh.map(([, is]) => (S[is[0]].el.texts ?? [])[0] ?? ''));
  if (openCh.length >= 2 && openCh.length === openBl.length && serialChannels) {
    const sig = (list, keyOf) => signature(list.map(keyOf));
    const chSig = openCh.map(([, is]) => sig(is, (i) => typeKey(S[i].el) ?? '?'));
    const blSig = openBl.map(([, js]) => sig(js, (j) => typeKey(T[j].el) ?? '?'));
    const known = blSig.every((x) => !x.includes('?'));
    if (new Set(chSig).size === 1 && (!known || new Set(blSig).size === 1) && (!known || blSig[0] === chSig[0])) {
      const ch = [...openCh].sort((a, b) => minNumber(S, a[1]) - minNumber(S, b[1]));
      const bl = [...openBl].sort((a, b) => byAddress(minAddress(T, a[1]), minAddress(T, b[1])));
      ch.forEach(([, is], k) => out.push(...solveUnit(S, T, M, is, bl[k][1], true)));
    }
  }
  return out;
}
