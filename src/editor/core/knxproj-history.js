const HISTORY_RE = /[ \t]*<HistoryEntries\b[^>]*?(?:\/>|>[\s\S]*?<\/HistoryEntries>)[ \t]*(?:\r?\n)?/;

export function dropHistoryEntries(text) {
  if (typeof text !== 'string' || !text.includes('<HistoryEntries')) return { text, removed: 0 };
  const out = text.replace(HISTORY_RE, '');
  return { text: out, removed: out === text ? 0 : 1 };
}
