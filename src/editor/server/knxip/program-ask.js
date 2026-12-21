export const PROMPT_TIMEOUT_MS = 10000;

export function askUser({ meta, item, question, signal, now = () => Date.now(), prompt = {} }) {
  const ms = Number.isFinite(prompt.ms) && prompt.ms >= 0 ? prompt.ms : PROMPT_TIMEOUT_MS;
  const setTimer = prompt.setTimer ?? setTimeout;
  const clearTimer = prompt.clearTimer ?? clearTimeout;
  return new Promise((resolve, reject) => {
    let timer = null;
    const done = (fn, v) => { clearTimer(timer); signal.removeEventListener('abort', onAbort); meta.pending = null; item.ask = null; fn(v); };
    const onAbort = () => done(reject, Object.assign(new Error('Abgebrochen'), { name: 'AbortError' }));
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    item.ask = { ...question, timeoutMs: ms, deadline: now() + ms };
    meta.pending = { id: item.id, answer: (yes) => done(resolve, yes === true) };
    timer = setTimer(() => done(resolve, true), ms);
  });
}

export function askView(ask, now = () => Date.now()) {
  if (!ask) return null;
  const { deadline, ...rest } = ask;
  return { ...structuredClone(rest), remainingMs: Number.isFinite(deadline) ? Math.max(0, Math.min(ask.timeoutMs, deadline - now())) : 0 };
}

export function answerPending(meta, yes) {
  if (!meta?.pending) return false;
  meta.pending.answer(yes === true);
  return true;
}
