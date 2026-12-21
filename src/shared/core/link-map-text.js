
function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

const STOP = new Set(['und', 'oder', 'fuer', 'von', 'vom', 'mit', 'im', 'am', 'zum', 'zur', 'der', 'die', 'das', 'den', 'dem', 'des', 'bei',
  'nach', 'the', 'of', 'for', 'and', 'to', 'in', 'at', 'via', 'objekt', 'object', 'kanal', 'channel', 'ch', 'kommunikationsobjekt']);

export const CONCEPTS = deepFreeze({
  status: ['status*', 'rueckmeld*', 'feedback*', 'state', 'states', 'zustand*', 'rm'],
  statusWeak: ['aktuell*', 'actual*'],
  switch: ['schalt*', 'switch*', 'ein', 'aus', 'an', 'on', 'off', 'umschalt*', 'toggle*'],
  dim: ['dimm*', 'dim', 'dimming*'],
  dimRel: ['relativ*', 'rel', 'heller', 'dunkler', 'brighter', 'darker'],
  value: ['absolut*', 'abs', 'helligkeit', 'helligkeitswert', 'dimmwert*', 'wert', 'werte', 'value*', 'brightness*', 'prozent*', 'percent*'],
  position: ['position*', 'pos', 'hoehe*', 'height*'],
  upDown: ['auf', 'ab', 'up', 'down', 'fahren*', 'move', 'moving'],
  step: ['stop', 'stopp*', 'lamell*', 'slat*', 'schritt*', 'step*'],
  shade: ['rolladen*', 'rollo*', 'jalousie*', 'shutter*', 'blind*', 'beschattung*', 'sonnenschutz*', 'markise*', 'raffstore*', 'behang*'],
  lock: ['sperr*', 'lock*', 'block*', 'disabl*', 'freigab*', 'freigeb*', 'enabl*'],
  force: ['zwang*', 'forced*', 'force*', 'priorit*', 'override*'],
  scene: ['szen*', 'scene*'],
  temperature: ['temperatur*', 'temp', 'temperature*'],
  measure: ['messwert*', 'messung*', 'measur*', 'istwert*', 'isttemp*', 'ist'],
  setpoint: ['soll*', 'setpoint*', 'basissoll*'],
  actuating: ['stellwert*', 'stellgr*', 'ventil*', 'valve*', 'actuating*', 'controlvalue'],
  heat: ['heiz*', 'heat*'],
  cool: ['kuehl*', 'cool*'],
  mode: ['betriebsart*', 'betriebsmod*', 'operatingmode', 'modus', 'mode', 'hvac', 'komfort*', 'comfort*', 'standby*', 'frostschutz*'],
  power: ['leistung*', 'power*', 'watt', 'wirkleistung*'],
  energy: ['zaehler*', 'energie*', 'energy*', 'counter*', 'meter', 'wirkarbeit*', 'kwh', 'verbrauch*', 'consumption*'],
  reset: ['reset*', 'ruecksetz*', 'zuruecksetz*'],
  time: ['uhrzeit*', 'zeit', 'time', 'clock', 'uhr'],
  date: ['datum*', 'date'],
  dayNight: ['nacht*', 'night*', 'tag', 'day'],
  presence: ['praesenz*', 'presence*', 'anwesen*', 'bewegung*', 'movement*', 'motion*', 'occupan*', 'pm', 'bwm'],
  contact: ['fenster*', 'window*', 'kontakt*', 'contact*', 'tuer', 'tuere*', 'door*'],
  humidity: ['feuchte*', 'luftfeuchte*', 'humid*'],
  lux: ['lux', 'beleuchtungsst*', 'illumin*'],
  wind: ['wind*'],
  rain: ['regen*', 'rain*'],
  color: ['farb*', 'color*', 'colour*', 'rgb*', 'hsv*'],
  colorTemp: ['farbtemp*', 'kelvin', 'colortemp*'],
  volume: ['lautst*', 'volume*'],
  alarm: ['alarm*'],
  fault: ['stoer*', 'fehler*', 'fault*', 'error*'],
  light: ['licht*', 'light*', 'leucht*', 'lamp*', 'beleucht*'],
  central: ['zentral*', 'central*', 'alle', 'all', 'global*'],
  fan: ['luefter*', 'fan', 'ventilat*'],
  short: ['kurz', 'short', 'tippen'],
  long: ['lang', 'long'],
});

const EXACT = new Map();
const PREFIX = [];
for (const [c, list] of Object.entries(CONCEPTS)) {
  for (const e of list) {
    if (e.endsWith('*')) PREFIX.push([e.slice(0, -1), c]);
    else EXACT.set(e, c);
  }
}
PREFIX.sort((a, b) => b[0].length - a[0].length);

export function foldWords(s) {
  return String(s ?? '').normalize('NFC').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])\1\1/g, '$1$1');
}

export function conceptsOf(word) {
  if (EXACT.has(word)) return [EXACT.get(word), null];
  let head = null;
  for (const [p, c] of PREFIX) if (word.startsWith(p)) { head = c; break; }
  let tail = null;
  let at = 0;
  for (let k = word.length - 4; k >= 3 && !tail; k--) {
    for (const [p, c] of PREFIX) if (p.length >= 4 && word.startsWith(p, k)) { tail = c; at = k; break; }
    const e = word.slice(k);
    if (!tail && e.length >= 5 && EXACT.has(e)) { tail = EXACT.get(e); at = k; }
  }
  if (!head) return tail ? [tail, null, word.slice(0, at)] : [null, null];
  return [head, tail && tail !== head ? tail : null];
}

export const conceptOf = (word) => conceptsOf(word)[0];

const PHRASES = [
  [/\bcontrol value\b/g, 'controlvalue'], [/\bactuating value\b/g, 'actuatingvalue'], [/\bset ?point\b/g, 'setpoint'],
  [/\boperating mode\b/g, 'operatingmode'], [/\bslat adjustment\b/g, 'slat'],
];

const TEXT_MAX = 512;

export function tokenize(text) {
  const out = [];
  let f = foldWords(String(text ?? '').slice(0, TEXT_MAX));
  for (const [re, w] of PHRASES) f = f.replace(re, w);
  for (const t of f.split(/[^a-z0-9]+/)) {
    if (!t || STOP.has(t)) continue;
    const [c, c2, stem] = conceptsOf(t);
    out.push(c2 ? { t, c, c2 } : stem ? { t, c, stem } : { t, c });
  }
  return out;
}

const POLARITY = new Map(Object.entries({
  richtung: [['auf', 'up', 'open', 'oeffnen', 'hoch', 'raise'], ['ab', 'down', 'close', 'schliessen', 'zu', 'runter', 'lower']],
  ein: [['ein', 'an', 'on'], ['aus', 'off']],
  hell: [['heller', 'brighter'], ['dunkler', 'darker']],
  tag: [['tag', 'day'], ['nacht', 'night']],
  dauer: [['kurz', 'short'], ['lang', 'long']],
}).flatMap(([axis, [plus, minus]]) => [...plus.map((w) => [w, `${axis}+`]), ...minus.map((w) => [w, `${axis}-`])]));
export const polarityOf = (t) => POLARITY.get(t);
const opposite = (a, b) => {
  const [x, y] = [POLARITY.get(a), POLARITY.get(b)];
  return !!x && !!y && x !== y && x.slice(0, -1) === y.slice(0, -1);
};

const STEM_OTHER = 0.3;
const STEM_PLAIN = 0.5;
const GENERIC = new Set(['wert', 'werte', 'value', 'values']);

export const ABBREV = 0.6;
const ABBREV_LEN = 3;
export function abbrevOf(a, b) {
  const [s, l] = a.t.length <= b.t.length ? [a, b] : [b, a];
  return s.t.length === ABBREV_LEN && l.t.length > ABBREV_LEN && !s.c && /^[a-z]+$/.test(s.t) && /^[a-z]+$/.test(l.t) && l.t.startsWith(s.t);
}

export function tokenSim(a, b) {
  const v = tokenSimStrict(a, b);
  return v || !abbrevOf(a, b) ? v : ABBREV;
}
const SPELLING = new Map([['manuell', 'manual'], ['manuelle', 'manual'], ['manueller', 'manual'], ['manuellen', 'manual']]);
const SPELLING_SIM = 0.85;
const spelled = (t) => SPELLING.get(t) ?? t;

export function tokenSimStrict(a, b) {
  if (a.t === b.t) return 1;
  if (spelled(a.t) === spelled(b.t)) return SPELLING_SIM;
  if (opposite(a.t, b.t)) return 0;
  if (a.c && a.c === b.c && (a.stem || b.stem) && a.stem !== b.stem) return a.stem && b.stem ? STEM_OTHER : STEM_PLAIN;
  if (a.c && a.c === b.c) return GENERIC.has(a.t) || GENERIC.has(b.t) ? 0.6 : 0.85;
  if ((a.c2 && (a.c2 === b.c || a.c2 === b.c2)) || (b.c2 && b.c2 === a.c)) return 0.65;
  if ((a.c === 'status' && b.c === 'statusWeak') || (a.c === 'statusWeak' && b.c === 'status')) return 0.7;
  if (/\d/.test(a.t) || /\d/.test(b.t)) return 0;
  const [s, l] = a.t.length <= b.t.length ? [a.t, b.t] : [b.t, a.t];
  if (s.length < 4) return 0;
  if (l.startsWith(s)) return 0.8;
  let p = 0;
  while (p < s.length && s[p] === l[p]) p++;
  if (p >= 5 && p >= 0.7 * s.length) return 0.7;
  if (l.endsWith(s)) return 0.7;
  if (s.length >= 5 && l.includes(s)) return 0.6;
  return 0;
}
