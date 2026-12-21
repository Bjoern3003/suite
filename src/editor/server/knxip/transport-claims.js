
const L_DATA_REQ = 0x11;
const TPCI_CONNECT = 0x80;
const TPCI_DISCONNECT = 0x81;

export function transportControl(cemi) {
  const b = cemi;
  if (!b || b.length < 2 || b[0] !== L_DATA_REQ) return null;
  const o = 2 + b[1];
  if (b.length < o + 8) return null;
  if (b[o + 1] & 0x80) return null;
  const len = b[o + 6];
  const tpci = b[o + 7];
  if (len !== 0) return null;
  const ia = (b[o + 4] << 8) | b[o + 5];
  if (tpci === TPCI_CONNECT) return { kind: 'connect', ia };
  if (tpci === TPCI_DISCONNECT) return { kind: 'disconnect', ia };
  return null;
}

export function createTransportClaims() {
  const held = new Map();
  return {
    claim(ia, owner) {
      const h = held.get(ia);
      if (h && h !== owner) return false;
      held.set(ia, owner);
      return true;
    },
    release(ia, owner) { if (held.get(ia) === owner) held.delete(ia); },
    releaseAll(owner) { for (const [ia, h] of [...held]) if (h === owner) held.delete(ia); },
    holder: (ia) => held.get(ia) ?? null,
    list: () => [...held].map(([ia, owner]) => ({ ia, owner })),
  };
}
