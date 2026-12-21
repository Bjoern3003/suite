
function solve(a, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r;
    if (Math.abs(a[piv][c]) < 1e-9) return null;
    [a[c], a[piv]] = [a[piv], a[c]];
    [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k < n; k++) a[r][k] -= f * a[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
    x[r] = s / a[r][r];
  }
  return x;
}

export function homography(from, to) {
  const norm = (pts) => {
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const sc = Math.max(1e-9, ...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
    return { cx, cy, sc };
  };
  const nf = norm(from);
  const nt = norm(to);
  const ata = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const atb = new Array(8).fill(0);
  const add = (row, rhs) => {
    for (let i = 0; i < 8; i++) {
      atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) ata[i][j] += row[i] * row[j];
    }
  };
  for (let i = 0; i < from.length; i++) {
    const u = (from[i][0] - nf.cx) / nf.sc;
    const v = (from[i][1] - nf.cy) / nf.sc;
    const x = (to[i][0] - nt.cx) / nt.sc;
    const y = (to[i][1] - nt.cy) / nt.sc;
    add([u, v, 1, 0, 0, 0, -u * x, -v * x], x);
    add([0, 0, 0, u, v, 1, -u * y, -v * y], y);
  }
  const h = solve(ata, atb);
  if (!h) return null;
  const [p, q, r, s, t, w, g, k] = h;
  return (u0, v0) => {
    const u = (u0 - nf.cx) / nf.sc;
    const v = (v0 - nf.cy) / nf.sc;
    const d = g * u + k * v + 1;
    return [((p * u + q * v + r) / d) * nt.sc + nt.cx, ((s * u + t * v + w) / d) * nt.sc + nt.cy];
  };
}

const OFFSETS = [[0, 0], [-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];

export const sampleMatrix = (bits, width, height, dim, map) => sampleGrid(bits, width, height, dim, dim, map);

export function sampleGrid(bits, width, height, cols, rows, map) {
  const out = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let dark = 0;
      for (let k = 0; k < 5; k++) {
        const [x, y] = map(col + 0.5 + OFFSETS[k][0], row + 0.5 + OFFSETS[k][1]);
        const px = Math.floor(x);
        const py = Math.floor(y);
        if (!(px >= 0 && py >= 0 && px < width && py < height)) {
          if (k === 0) return null;
          continue;
        }
        dark += bits[py * width + px];
      }
      out[row * cols + col] = dark >= 3 ? 1 : 0;
    }
  }
  return out;
}

export function timingScore(bits, width, height, dim, map) {
  let ok = 0;
  let n = 0;
  for (let i = 8; i < dim - 8; i++) {
    for (const [u, v] of [[i + 0.5, 6.5], [6.5, i + 0.5]]) {
      const [x, y] = map(u, v);
      const px = Math.floor(x);
      const py = Math.floor(y);
      n++;
      if (px >= 0 && py >= 0 && px < width && py < height && bits[py * width + px] === (i % 2 === 0 ? 1 : 0)) ok++;
    }
  }
  return n ? ok / n : 0;
}
