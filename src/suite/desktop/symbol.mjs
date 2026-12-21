import { GREEN, STUFEN } from '../../shared/desktop-kit/werkzeug-zeichen.mjs';

const LOGO_BOX = 32;

export function logoInner(svgText) {
  const m = /<svg\b[^>]*>([\s\S]*)<\/svg>/.exec(String(svgText));
  if (!m) throw new Error('Logo: kein svg-Element');
  return m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/(fill|stroke)="(?!none)[^"]*"/g, '$1="#fff"').trim();
}

export function suiteStufeSvg(T, logoText) {
  const st = STUFEN.find((x) => x.T === T);
  if (!st) throw new Error(`Unbekannte Stufe ${T}`);
  const scale = st.S / LOGO_BOX;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${T}" height="${T}" viewBox="0 0 ${T} ${T}" fill="none">
<rect width="${T}" height="${T}" rx="${st.rx}" fill="${GREEN}"/>
<g transform="translate(${st.v} ${st.v}) scale(${scale})">
${logoInner(logoText)}
</g>
</svg>
`;
}
