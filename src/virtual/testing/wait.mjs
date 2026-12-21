export async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeit abgelaufen');
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
