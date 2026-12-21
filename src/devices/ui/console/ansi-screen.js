
export const MAX_LINES = 5000;
const MAX_COLS = 4000;

export function createAnsiScreen({ maxLines = MAX_LINES, onCommit = () => {}, onLive = () => {} } = {}) {
  const lines = [];
  let chars = [];
  let styles = [];
  let col = 0;
  let fg = 0;
  let bold = false;
  let mode = 'text';
  let params = '';

  const style = () => fg | (bold ? 32 : 0);

  function spansOf(cs, ss) {
    const out = [];
    for (let i = 0; i < cs.length; i += 1) {
      const last = out[out.length - 1];
      if (last && last.s === ss[i]) last.text += cs[i];
      else out.push({ text: cs[i], s: ss[i] });
    }
    return out.map((o) => ({ text: o.text, fg: o.s & 31, bold: (o.s & 32) !== 0 }));
  }

  function commit(spans) {
    lines.push(spans);
    let trimmed = 0;
    while (lines.length > maxLines) { lines.shift(); trimmed += 1; }
    onCommit(spans, trimmed);
  }

  function newline() {
    commit(spansOf(chars, styles));
    chars = [];
    styles = [];
    col = 0;
  }

  function put(ch) {
    if (col >= MAX_COLS) { newline(); }
    while (chars.length < col) { chars.push(' '); styles.push(0); }
    chars[col] = ch;
    styles[col] = style();
    col += 1;
  }

  function sgr(p) {
    const list = p === '' ? [0] : p.split(';').map((x) => (x === '' ? 0 : Number(x)));
    for (let i = 0; i < list.length; i += 1) {
      const n = list[i];
      if (n === 0) { fg = 0; bold = false; } else if (n === 1) bold = true; else if (n === 22) bold = false; else if (n === 39) fg = 0;
      else if (n >= 30 && n <= 37) fg = n - 29;
      else if (n >= 90 && n <= 97) fg = n - 81;
      else if (n === 38 || n === 48) i += list[i + 1] === 5 ? 2 : list[i + 1] === 2 ? 4 : 0;
    }
  }

  function csi(final) {
    const n = Math.max(1, Number.parseInt(params, 10) || 1);
    if (final === 'm') sgr(params);
    else if (final === 'K') {
      const k = Number.parseInt(params, 10) || 0;
      if (k === 2) { chars = []; styles = []; col = 0; } else if (k === 1) { for (let j = 0; j < Math.min(col, chars.length); j += 1) { chars[j] = ' '; styles[j] = 0; } } else { chars.length = Math.min(chars.length, col); styles.length = chars.length; }
    } else if (final === 'C') col = Math.min(MAX_COLS, col + n);
    else if (final === 'D') col = Math.max(0, col - n);
    else if (final === 'G') col = Math.min(MAX_COLS, Math.max(0, n - 1));
  }

  function feed(ch) {
    const c = ch.codePointAt(0);
    if (mode === 'esc') {
      if (ch === '[') { mode = 'csi'; params = ''; } else if (ch === ']') mode = 'osc'; else mode = 'text';
      return;
    }
    if (mode === 'csi') {
      if ((c >= 0x30 && c <= 0x3f) || ch === ' ') { params += ch; if (params.length > 64) mode = 'text'; } else { mode = 'text'; if (c >= 0x40 && c <= 0x7e) csi(ch); }
      return;
    }
    if (mode === 'osc') { if (ch === '\x07') mode = 'text'; else if (ch === '\x1b') mode = 'oscEsc'; return; }
    if (mode === 'oscEsc') { mode = 'text'; return; }
    if (ch === '\x1b') { mode = 'esc'; return; }
    if (ch === '\n') newline();
    else if (ch === '\r') col = 0;
    else if (ch === '\b') col = Math.max(0, col - 1);
    else if (ch === '\t') { const to = (Math.floor(col / 8) + 1) * 8; while (col < to) put(' '); } else if (c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0)) { } else put(ch);
  }

  const live = () => spansOf(chars, styles);

  return {
    write(text) {
      for (const ch of String(text)) feed(ch);
      onLive(live());
    },
    note(text) {
      if (chars.length) newline();
      mode = 'text';
      commit([{ text: String(text), fg: 0, bold: false, note: true }]);
      onLive([]);
    },
    clear() { lines.length = 0; chars = []; styles = []; col = 0; mode = 'text'; fg = 0; bold = false; onLive([]); },
    text: () => [...lines.map((l) => l.map((s) => s.text).join('')), chars.join('')].join('\n').replace(/\n$/, ''),
    get lines() { return lines; },
    live,
    get lineCount() { return lines.length; },
  };
}
