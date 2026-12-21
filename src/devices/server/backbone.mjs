export function createBackbone({ projects = null, keyring = null } = {}) {
  const fromProject = () => { try { return projects?.backbone?.() ?? null; } catch { return null; } };
  return {
    key() {
      const p = fromProject();
      if (p?.mode === 'off') return null;
      if (p?.key) return p.key;
      try { return keyring?.backboneKey?.() ?? null; } catch { return null; }
    },
    open: () => fromProject()?.mode === 'off',
  };
}
