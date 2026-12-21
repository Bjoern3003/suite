const OPEN_TAG = /<([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*>/y;
const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13;

export function collapseBlankElements(text) {
  let i = text.indexOf('</');
  if (i < 0) return text;
  let out = null;
  let copied = 0;
  while (i >= 0) {
    let j = i;
    while (j > 0 && isSpace(text.charCodeAt(j - 1))) j--;
    if (j < i && j > 1 && text.charCodeAt(j - 1) === 62 && text.charCodeAt(j - 2) !== 47) {
      const s = text.lastIndexOf('<', j - 1);
      if (s >= copied) {
        OPEN_TAG.lastIndex = s;
        const m = OPEN_TAG.exec(text);
        if (m && s + m[0].length === j && text.startsWith(m[1], i + 2)) {
          let k = i + 2 + m[1].length;
          while (k < text.length && isSpace(text.charCodeAt(k))) k++;
          if (text.charCodeAt(k) === 62) {
            (out ??= []).push(text.slice(copied, s), `<${m[1]}${m[2]} />`);
            copied = k + 1;
            i = text.indexOf('</', copied);
            continue;
          }
        }
      }
    }
    i = text.indexOf('</', i + 2);
  }
  if (!out) return text;
  out.push(text.slice(copied));
  return out.join('');
}
