import { createFormDialog } from './form-dialog.js';
import { t, locale } from './i18n.js';

const langName = (code) => {
  try { return new Intl.DisplayNames([locale()], { type: 'language' }).of(code) ?? code; } catch { return code; }
};

async function languageFor(it, rest, memo, { lang, onPrompt }) {
  if (it.lang) return it.lang;
  const langs = it.langs ?? [];
  if (!langs.length) return '';
  if (memo.lang && langs.includes(memo.lang)) return memo.lang;
  const first = langs.find((l) => /^en/i.test(l)) ?? langs[0];
  const more = rest.filter((x) => !x.lang).length;
  const sprache = langName(lang?.() ?? '');
  const fields = [{ key: 'lang', label: t('Sprache'), type: 'select', value: first, options: langs.map((l) => ({ value: l, label: langName(l) })) }];
  if (more) fields.push({ key: 'all', label: t('Für alle weiteren Produkte ohne {sprache} übernehmen', { sprache }), type: 'checkbox', value: false });
  const prompt = createFormDialog(document.body, {
    title: t('„{produkt}“ gibt es nicht in {sprache}. In welcher Sprache laden?', { produkt: it.name, sprache }),
    icon: 'translate', fields, okLabel: t('Laden'), cancelLabel: t('Überspringen'),
  });
  onPrompt?.(prompt);
  const r = await prompt.result;
  onPrompt?.(null);
  if (!r) return null;
  if (r.all) memo.lang = r.lang;
  return r.lang;
}

export async function downloadOnline({ api, market = '', items, lang, signal, stopped = () => false, onProgress, onPrompt }) {
  const files = [];
  const bad = [];
  const memo = { lang: '' };
  for (const [i, it] of items.entries()) {
    if (stopped()) break;
    onProgress?.(i, items.length);
    const l = await languageFor(it, items.slice(i + 1), memo, { lang, onPrompt });
    if (l === null) continue;
    if (stopped()) break;
    try {
      const r = await api.download(market, it.id, l || undefined, { signal });
      files.push(new File([r.blob], r.name));
    } catch (e) {
      if (stopped()) break;
      bad.push(`${it.name}: ${e?.message ?? e}`);
    }
  }
  return { files, bad };
}
