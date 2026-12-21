import { el } from './dom.js';

const CLS = Object.freeze({ part: 'nav-text-part', sep: 'nav-text-sep' });

export function navTokens(parts) {
  const out = [];
  parts.forEach((p, i) => {
    if (i === 0) { if (p) out.push({ kind: 'part', text: p }); return; }
    if (p) out.push({ kind: 'sep', text: ' > ' }, { kind: 'part', text: p });
    else out.push({ kind: 'sep', text: ' >' });
  });
  const last = out.findLast((k) => k.kind === 'part');
  if (last) last.current = true;
  return out;
}

export const navText = (tokens) => tokens.map((k) => k.text).join('');

export function setNavTokens(host, tokens) {
  const kids = [...host.children];
  const same = kids.length === tokens.length && tokens.every((k, i) => kids[i].textContent === k.text && kids[i].classList.contains(CLS[k.kind]) && kids[i].classList.contains('is-current') === !!k.current)
    && host.childNodes.length === kids.length;
  if (same) return;
  host.replaceChildren(...tokens.map((k) => el('span', `${CLS[k.kind]}${k.current ? ' is-current' : ''}`, { text: k.text })));
}
