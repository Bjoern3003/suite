
export const KEYS = 12;
export const LEVELS = 3;
export const ICON_PARAMS = ['FunctionIconsZero', 'FunctionIconsOne', 'FunctionIconsTwo', 'FunctionIconsThree'];
export const SLOT_FIRST = 2;
export const SLOT_LAST = 35;

export function usedNames() {
  const names = [];
  for (let k = 0; k < KEYS; k++) names.push(`FunctionDescriptionString_${k}`, `FunctionDescription_${k}`, ...ICON_PARAMS.map((p) => `${p}_${k}`));
  for (let j = 0; j < KEYS / 2; j++) names.push(`d_EingangType_${2 * j}_${2 * j + 1}`);
  for (let n = 0; n < LEVELS; n++) names.push(`PageStrings_${n}`, `PageIcons_${n}`);
  return names;
}

export function symbolCell(row) {
  if (!row) return { kind: 'inactive' };
  const v = Number(row.value);
  if (row.value === '' || !Number.isInteger(v) || v < SLOT_FIRST || v > SLOT_LAST) return { kind: 'special', value: String(row.value ?? '') };
  return { kind: 'symbol', slot: v, name: row.name };
}

export function buildModel(rows) {
  const by = new Map();
  for (const r of rows ?? []) if (r && r.active !== false && !by.has(r.name)) by.set(r.name, r);
  const val = (name) => by.get(name)?.value;

  const pairName = (j) => `d_EingangType_${2 * j}_${2 * j + 1}`;
  const pairsKnown = (rows ?? []).some((r) => r && /^d_EingangType_\d+_\d+$/.test(r.name));
  const activePair = (k) => by.has(pairName(Math.floor(k / 2)));
  const pairKind = (k) => {
    if (!pairsKnown) return 'single';
    const v = val(pairName(Math.floor(k / 2)));
    return v === undefined || v === '0' ? 'off' : v === '1' ? 'grouped' : 'single';
  };
  const labelOf = (k) => {
    const text = by.get(`FunctionDescriptionString_${k}`);
    if (text) return { kind: 'text', text: String(text.value ?? '').trim() };
    const choice = by.get(`FunctionDescription_${k}`);
    if (choice) return { kind: 'choice', value: Number(choice.value) };
    return { kind: 'none' };
  };
  const present = (k) => by.has(`FunctionDescriptionString_${k}`) || by.has(`FunctionDescription_${k}`) || ICON_PARAMS.some((p) => by.has(`${p}_${k}`));
  const levelNs = [];
  for (let n = 0; n < LEVELS; n++) if (by.has(`PageIcons_${n}`) || by.has(`PageStrings_${n}`)) levelNs.push(n);

  const makeKey = (k) => {
    const pair = pairKind(k);
    let label = labelOf(k);
    if (pair === 'grouped' && k % 2 === 1) label = labelOf(k - 1);
    return { k, pair, label, cells: ICON_PARAMS.map((p) => symbolCell(by.get(`${p}_${k}`))) };
  };
  const allKeys = Array.from({ length: KEYS }, (_, k) => k);
  const withPair = allKeys.filter(activePair);
  const keyNs = pairsKnown ? (withPair.length ? withPair : allKeys) : levelNs.length ? allKeys.filter(present) : allKeys;
  const found = pairsKnown || levelNs.length > 0 || allKeys.some(present);
  if (!found) return { found: false, groups: [] };
  if (!levelNs.length) return { found, groups: [{ level: null, keys: keyNs.map(makeKey) }] };
  const per = Math.max(1, Math.ceil(keyNs.length / levelNs.length));
  return {
    found,
    groups: levelNs.map((n, i) => ({
      level: { n, text: String(val(`PageStrings_${n}`) ?? '').trim(), cell: symbolCell(by.get(`PageIcons_${n}`)) },
      keys: keyNs.slice(i * per, (i + 1) * per).map(makeKey),
    })),
  };
}

export async function readModel(params, onStep = () => {}) {
  onStep(0, 2);
  const symbols = (await params.list({ names: usedNames().filter((n) => !n.startsWith('d_EingangType_')), activeOnly: true })) ?? [];
  onStep(1, 2);
  const pairs = (await params.list({ pattern: 'd_EingangType_*' })) ?? [];
  onStep(2, 2);
  return buildModel([...symbols, ...pairs]);
}

export async function writeSymbol(params, name, slot, label) {
  if (!Number.isInteger(slot) || slot < SLOT_FIRST || slot > SLOT_LAST) throw Object.assign(new Error('slot'), { code: 'invalid' });
  return params.set({ [name]: String(slot) }, label ? { label } : undefined);
}

export const usedTab = Object.freeze({
  available: (applicationId) => /_A-008[0-9A-F]/i.test(String(applicationId ?? '')),
  first: SLOT_FIRST,
  last: SLOT_LAST,
  readModel,
  writeSymbol,
});
