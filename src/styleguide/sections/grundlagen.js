import { el } from '../../shared/ui/dom.js';
import { createSplitter } from '../../shared/ui/splitter.js';
import { sample, frame, row, tokenTable } from './helfer.js';

export const SECTIONS_GRUNDLAGEN = [
  { name: 'tokens-farben', bereich: 'grundlagen', doku: 'grundlagen/tokens.md', title: 'Farben', css: 'src/shared/design/tokens.css', api: '--color-…',
    intro: 'Alle Farb-Tokens aus src/shared/design/tokens.css (aus dem geladenen CSS gelesen). Komponenten verwenden nur diese Variablen.',
    build: (body) => body.append(tokenTable('tokens-farben')) },
  { name: 'tokens-schrift', bereich: 'grundlagen', doku: 'grundlagen/tokens.md', title: 'Schrift', css: 'src/shared/design/tokens.css', api: '--font-…, --line-height',
    intro: 'Segoe UI, Grundschrift 12/16 px, Überschriften 14 px Semibold; einfarbige Emoji über „Segoe UI Symbol“.',
    build: (body) => body.append(tokenTable('tokens-schrift')) },
  { name: 'tokens-masse', bereich: 'grundlagen', doku: 'grundlagen/tokens.md', title: 'Maße', css: 'src/shared/design/tokens.css', api: '--size-…, --space-…',
    intro: 'Maße (ganze Pixel). Der Balken zeigt die Länge; berechnete Werte (calc) wie im CSS.',
    build: (body) => body.append(tokenTable('tokens-masse')) },

  { name: 'fonts', bereich: 'grundlagen', doku: 'grundlagen/schrift-grundstile.md', title: 'Schriftdateien', css: 'src/shared/design/components/fonts.css', api: 'font-family: Selawik',
    intro: 'Selawik (Microsoft, SIL OFL 1.1) ersetzt Segoe UI, wo diese fehlt (Linux, Docker, Mac); Gewichte 300, 400, 600, 700, lokal ausgeliefert. Wo Segoe UI installiert ist, gewinnt sie (--font-family).',
    build(body) {
      const line = (w, text) => el('div', '', { text, style: `font-family:Selawik;font-weight:${w};font-size:var(--font-size-l);line-height:24px` });
      body.append(row(
        sample('Selawik in vier Gewichten (Light 300 · Regular 400 · Semibold 600 · Bold 700)', frame('sg-pad', 'width:470px',
          line(300, 'Parameter der Applikation – Light'), line(400, 'Parameter der Applikation – Regular'),
          line(600, 'Parameter der Applikation – Semibold'), line(700, 'Parameter der Applikation – Bold')))));
    } },

  { name: 'base', bereich: 'grundlagen', doku: 'grundlagen/schrift-grundstile.md', title: 'Grundlage', css: 'src/shared/design/components/base.css', api: '–',
    intro: 'Box-Modell, Schrift und Textfarbe der Seite, Fensterrahmen 1 px OpenKNX-Grün, [hidden] verbirgt immer, Emoji einfarbig.',
    build(body) {
      body.append(row(
        sample('Grundschrift 12/16 px, --color-text', frame('sg-pad', '', el('div', '', { text: 'Parameter der Applikation – Grundschrift Segoe UI 12 px' }))),
        sample('Emoji einfarbig (font-variant-emoji: text)', frame('sg-pad', '', el('div', '', { text: 'Kanal C ⛔ suspendiert · ⚠ Hinweis · ✔ fertig' }))),
        sample('Fensterrahmen (body)', frame('sg-pad sg-window', '', el('div', '', { text: '1 px --color-openknx-green' }))),
      ));
    } },

  { name: 'active-area', bereich: 'grundlagen', doku: 'grundlagen/aktiver-bereich.md', title: 'Aktiver Bereich und Trenner', css: 'src/shared/design/components/active-area.css', api: 'region-mark.js: installRegionMark(), reapplyRegion(), regionSnapshot(), restoreRegion(desc), onRegionChange(cb); splitter.js: Option snap',
    intro: 'Der zuletzt bediente Bereich trägt .is-last-region: 2-px-Linie --color-accent oben (z-index 4). Zweifarbige Trenner schlank 4 px: --color-border 1 | --color-splitter-mid 2 | --color-border 1 (::before der .splitter; vor dem Eigenschaften-Panel letztes Pixel durchsichtig, Kontexthilfe einfarbig 3 px; die Linie liegt nur auf dem eigenen Platz des Griffs und dem Rand eines Nachbarn); der 5-px-Griff bleibt unsichtbar darüber. Beim Ziehen rastet die Größe über snap() auf Ziele im Abstand von höchstens 8 px ein.',
    build(body) {
      const marked = el('div', 'sg-pane is-last-region is-last-region--static', { style: 'width:180px', text: 'zuletzt bedient (.is-last-region)' });
      const rowFrame = frame('sg-flex', 'width:470px;height:120px', marked, el('div', 'sg-pane sg-pane--fill', { text: 'anderer Bereich' }));
      const lower = el('div', 'sg-pane is-last-region is-last-region--static', { style: 'height:70px', text: 'unten, zuletzt bedient' });
      const colFrame = frame('sg-flex sg-flex--col', 'width:470px;height:160px', el('div', 'sg-pane sg-pane--fill', { text: 'oben' }), el('div', 'splitter splitter--top'), lower);
      body.append(row(sample('Trenner senkrecht, links der markierte Bereich', rowFrame), sample('Trenner waagerecht, unten der markierte Bereich', colFrame)));
      createSplitter(marked, { key: 'demo-active-area', edge: 'right', min: 100, max: () => 380, snap: () => [180, 300] });
    } },

  { name: 'overlay-scrollbar', bereich: 'grundlagen', doku: 'grundlagen/scrollbalken.md', title: 'Scrollbalken als Linie über dem Inhalt (BED-41)', css: 'src/shared/design/components/overlay-scrollbar.css', api: 'overlay-scrollbar.js: installOverlayScrollbars() – einmal je Werkzeug beim Start; Ausnahme: Attribut data-no-overlay-scrollbar',
    intro: 'Einheitlicher, schlanker Scrollbalken für jedes scrollbare Feld: eine 4 px breite Linie über dem Inhalt, ohne Bahn und Pfeile, nimmt keinen Platz. Sie erscheint bei Mausbewegung im Feld und beim Rollen, wird unter der Maus 6 px breit und dunkler und ist ziehbar; ein Klick in die Bahn blättert eine Seite. Kein eigener Code je Feld: main.js ruft installOverlayScrollbars() auf, alle Felder dieser Seite zeigen die Linie.',
    build(body) {
      const rows = (n) => Array.from({ length: n }, (_, i) => el('div', '', { style: 'padding:4px 8px' }, `Zeile ${i + 1}`));
      body.append(
        row(
          sample('Senkrecht: Liste mit Überlauf (Maus darüber bewegen oder rollen)', el('div', '', { style: 'width:240px;height:120px;overflow:auto;border:1px solid var(--color-border)' }, ...rows(30))),
          sample('Waagerecht und senkrecht: beide Linien, die Ecke bleibt frei', el('div', '', { style: 'width:240px;height:120px;overflow:auto;border:1px solid var(--color-border)' }, el('div', '', { style: 'width:480px' }, ...rows(30))))));
    } },
];
