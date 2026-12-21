export function holdCalc(st) {
  if (!st.model?.calcs?.length) return () => {};
  const o = st.calcOpen ??= { n: 0, values: { ...st.values } };
  o.n++;
  return () => { if (--o.n === 0 && st.calcOpen === o) st.calcOpen = null; };
}
