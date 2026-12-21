export function createExportLock() {
  const counts = new Map();
  return {
    hold(prj) {
      counts.set(prj, (counts.get(prj) ?? 0) + 1);
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        const n = (counts.get(prj) ?? 1) - 1;
        if (n > 0) counts.set(prj, n); else counts.delete(prj);
      };
    },
    active: (prj) => counts.has(prj),
  };
}
