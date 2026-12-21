export function createOperationLinks({ now = () => Date.now(), keepMs = 10 * 60 * 1000 } = {}) {
  const map = new Map();
  const valid = (id) => typeof id === 'string' && !!id;
  const sweep = () => { for (const [k, m] of map) if (!m.active && now() - m.at > keepMs) map.delete(k); };
  return {
    keyOf(id, choice = null) {
      if (!valid(id)) return null;
      sweep();
      const m = map.get(id);
      return m && (m.connected || m.choice === choice) ? m.key : null;
    },
    groupOf: (id) => map.get(id)?.group ?? null,
    connected: (id) => map.get(id)?.connected === true,
    bind(id, key, { choice = null, connected = true, active = false, group = null } = {}) {
      if (!valid(id) || !key) return;
      sweep();
      map.set(id, { key, at: now(), choice, connected, active, group });
    },
    done(id) { const m = map.get(id); if (m) { m.at = now(); m.active = false; } },
  };
}
