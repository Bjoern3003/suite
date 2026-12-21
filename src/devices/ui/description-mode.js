export function createDescriptionMode() {
  let on = false;
  const subs = new Set();
  const mode = {
    on: () => on,
    apply(value) {
      const next = value === true;
      if (next === on) return;
      on = next;
      for (const f of [...subs]) f();
    },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    async refresh(api) {
      try { mode.apply((await api.language.get())?.descriptionInName); } catch { }
    },
  };
  return mode;
}
export const descriptionMode = createDescriptionMode();
