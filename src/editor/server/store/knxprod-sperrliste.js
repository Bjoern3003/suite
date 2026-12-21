export const KNXPROD_SPERRLISTE = [];

export function sperrlisteMaengel(liste = KNXPROD_SPERRLISTE) {
  const out = [];
  liste.forEach((e, i) => {
    if (typeof e?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) out.push({ index: i, problem: 'sha256' });
    if (typeof e?.grund !== 'string' || e.grund.trim().length < 10) out.push({ index: i, problem: 'grund' });
  });
  return out;
}

export function sperrlisteEintrag(sha256, liste = KNXPROD_SPERRLISTE) {
  return liste.find((e) => e.sha256 === sha256) ?? null;
}
