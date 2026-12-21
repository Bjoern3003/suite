
const RAW = [
  [10, 10, 8, 8, 5, [[1, 3]]], [12, 12, 10, 10, 7, [[1, 5]]], [14, 14, 12, 12, 10, [[1, 8]]], [16, 16, 14, 14, 12, [[1, 12]]],
  [18, 18, 16, 16, 14, [[1, 18]]], [20, 20, 18, 18, 18, [[1, 22]]], [22, 22, 20, 20, 20, [[1, 30]]], [24, 24, 22, 22, 24, [[1, 36]]],
  [26, 26, 24, 24, 28, [[1, 44]]], [32, 32, 14, 14, 36, [[1, 62]]], [36, 36, 16, 16, 42, [[1, 86]]], [40, 40, 18, 18, 48, [[1, 114]]],
  [44, 44, 20, 20, 56, [[1, 144]]], [48, 48, 22, 22, 68, [[1, 174]]], [52, 52, 24, 24, 42, [[2, 102]]], [64, 64, 14, 14, 56, [[2, 140]]],
  [72, 72, 16, 16, 36, [[4, 92]]], [80, 80, 18, 18, 48, [[4, 114]]], [88, 88, 20, 20, 56, [[4, 144]]], [96, 96, 22, 22, 68, [[4, 174]]],
  [104, 104, 24, 24, 56, [[6, 136]]], [120, 120, 18, 18, 68, [[6, 175]]], [132, 132, 20, 20, 62, [[8, 163]]], [144, 144, 22, 22, 62, [[8, 156], [2, 155]]],
  [8, 18, 6, 16, 7, [[1, 5]]], [8, 32, 6, 14, 11, [[1, 10]]], [12, 26, 10, 24, 14, [[1, 16]]], [12, 36, 10, 16, 18, [[1, 22]]],
  [16, 36, 14, 16, 24, [[1, 32]]], [16, 48, 14, 22, 28, [[1, 49]]],
];

export const DM_SIZES = Object.freeze(RAW.map(([rows, cols, regionRows, regionCols, ecc, blocks]) => {
  const count = blocks.reduce((n, [c]) => n + c, 0);
  const data = blocks.reduce((n, [c, d]) => n + c * d, 0);
  return Object.freeze({ rows, cols, regionRows, regionCols, ecc, blocks, data, total: data + ecc * count });
}));

export function dmLogicalSize(size) {
  return { rows: (size.rows / (size.regionRows + 2)) * size.regionRows, cols: (size.cols / (size.regionCols + 2)) * size.regionCols };
}

export function dmPlacement(nrow, ncol) {
  const words = [];
  const used = new Uint8Array(nrow * ncol);
  const pos = (row, col) => {
    let r = row;
    let c = col;
    if (r < 0) { r += nrow; c += 4 - ((nrow + 4) & 7); }
    if (c < 0) { c += ncol; r += 4 - ((ncol + 4) & 7); }
    used[r * ncol + c] = 1;
    return [r, c];
  };
  const utah = (row, col) => [pos(row - 2, col - 2), pos(row - 2, col - 1), pos(row - 1, col - 2), pos(row - 1, col - 1), pos(row - 1, col), pos(row, col - 2), pos(row, col - 1), pos(row, col)];
  const corner1 = () => [pos(nrow - 1, 0), pos(nrow - 1, 1), pos(nrow - 1, 2), pos(0, ncol - 2), pos(0, ncol - 1), pos(1, ncol - 1), pos(2, ncol - 1), pos(3, ncol - 1)];
  const corner2 = () => [pos(nrow - 3, 0), pos(nrow - 2, 0), pos(nrow - 1, 0), pos(0, ncol - 4), pos(0, ncol - 3), pos(0, ncol - 2), pos(0, ncol - 1), pos(1, ncol - 1)];
  const corner3 = () => [pos(nrow - 3, 0), pos(nrow - 2, 0), pos(nrow - 1, 0), pos(0, ncol - 2), pos(0, ncol - 1), pos(1, ncol - 1), pos(2, ncol - 1), pos(3, ncol - 1)];
  const corner4 = () => [pos(nrow - 1, 0), pos(nrow - 1, ncol - 1), pos(0, ncol - 3), pos(0, ncol - 2), pos(0, ncol - 1), pos(1, ncol - 3), pos(1, ncol - 2), pos(1, ncol - 1)];
  let row = 4;
  let col = 0;
  const done = [false, false, false, false];
  do {
    if (row === nrow && col === 0 && !done[0]) { words.push(corner1()); row -= 2; col += 2; done[0] = true; }
    else if (row === nrow - 2 && col === 0 && (ncol & 3) !== 0 && !done[1]) { words.push(corner2()); row -= 2; col += 2; done[1] = true; }
    else if (row === nrow + 4 && col === 2 && (ncol & 7) === 0 && !done[2]) { words.push(corner4()); row -= 2; col += 2; done[2] = true; }
    else if (row === nrow - 2 && col === 0 && (ncol & 7) === 4 && !done[3]) { words.push(corner3()); row -= 2; col += 2; done[3] = true; }
    else {
      do {
        if (row >= 0 && row < nrow && col >= 0 && col < ncol && !used[row * ncol + col]) words.push(utah(row, col));
        row -= 2; col += 2;
      } while (row >= 0 && col < ncol);
      row += 1; col += 3;
      do {
        if (row >= 0 && row < nrow && col >= 0 && col < ncol && !used[row * ncol + col]) words.push(utah(row, col));
        row += 2; col -= 2;
      } while (row < nrow && col >= 0);
      row += 3; col += 1;
    }
  } while (row < nrow || col < ncol);
  const spare = [];
  if (!used[(nrow - 1) * ncol + ncol - 1]) spare.push([nrow - 1, ncol - 1], [nrow - 1, ncol - 2], [nrow - 2, ncol - 1], [nrow - 2, ncol - 2]);
  return { words, spare };
}
