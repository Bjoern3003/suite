
export function coverPlan(srcW, srcH, dstW, dstH) {
  const scale = Math.max(dstW / srcW, dstH / srcH);
  const offX = (srcW * scale - dstW) / 2;
  const offY = (srcH * scale - dstH) / 2;
  const axis = (n, off, max) => {
    const at = new Int32Array(n);
    const f = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = Math.min(max - 1, Math.max(0, (i + 0.5 + off) / scale - 0.5));
      const i0 = Math.min(max - 2, Math.floor(s));
      at[i] = Math.max(0, i0);
      f[i] = max < 2 ? 0 : s - at[i];
    }
    return [at, f];
  };
  const [xs, fx] = axis(dstW, offX, srcW);
  const [ys, fy] = axis(dstH, offY, srcH);
  return { scale, offX, offY, xs, fx, ys, fy };
}

export function scaleCover(srcW, srcH, rowAt, dstW, dstH) {
  const { xs, fx, ys, fy } = coverPlan(srcW, srcH, dstW, dstH);
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const one = srcW < 2 ? 0 : 4;
  for (let y = 0; y < dstH; y++) {
    const a = rowAt(ys[y]);
    const b = srcH < 2 ? a : rowAt(ys[y] + 1);
    const wy = fy[y];
    for (let x = 0; x < dstW; x++) {
      const i = xs[x] * 4;
      const j = i + one;
      const wx = fx[x];
      const w00 = (1 - wx) * (1 - wy) * a[i + 3], w01 = wx * (1 - wy) * a[j + 3];
      const w10 = (1 - wx) * wy * b[i + 3], w11 = wx * wy * b[j + 3];
      const al = w00 + w01 + w10 + w11;
      const o = (y * dstW + x) * 4;
      if (al > 0) for (let c = 0; c < 3; c++) out[o + c] = (a[i + c] * w00 + a[j + c] * w01 + b[i + c] * w10 + b[j + c] * w11) / al;
      out[o + 3] = al;
    }
  }
  return out;
}
