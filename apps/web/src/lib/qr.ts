// A small QR Code encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1–15
// (up to 412 bytes), all eight masks scored. Enough for a VietQR payment payload (~150 bytes).
// Written here because the app has no QR dependency; verified by decoding with OpenCV.

// Level M, per version: [EC codewords per block, [blocks, data codewords]...]
const TABLE: (number | [number, number])[][] = [
  [10, [1, 16]],
  [16, [1, 28]],
  [26, [1, 44]],
  [18, [2, 32]],
  [24, [2, 43]],
  [16, [4, 27]],
  [18, [4, 31]],
  [22, [2, 38], [2, 39]],
  [22, [3, 36], [2, 37]],
  [26, [4, 43], [1, 44]],
  [30, [1, 50], [4, 51]],
  [22, [6, 36], [2, 37]],
  [22, [8, 37], [1, 38]],
  [24, [4, 40], [5, 41]],
  [24, [5, 41], [5, 42]],
];
const BLOCKS = TABLE.map(([ec, ...groups]) => ({ ec: ec as number, groups: groups as [number, number][] }));
const ALIGN: number[][] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
];

// ── GF(256) Reed–Solomon ────────────────────────────────────────────────────────────────────
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function generator(n: number): number[] {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j]!;
      next[j + 1] ^= mul(g[j]!, EXP[i]!);
    }
    g = next;
  }
  return g;
}
function ecc(data: number[], n: number): number[] {
  const g = generator(n);
  const r = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const c = r[i]!;
    if (c !== 0) for (let j = 0; j < g.length; j++) r[i + j] ^= mul(g[j]!, c);
  }
  return r.slice(data.length);
}

// ── data codewords ──────────────────────────────────────────────────────────────────────────
const capacity = (v: number) => BLOCKS[v - 1]!.groups.reduce((s, [count, len]) => s + count * len, 0);

function codewords(bytes: Uint8Array, v: number): number[] {
  const bits: number[] = [];
  const put = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const cap = capacity(v) * 8;
  put(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < capacity(v); pad ^= 0xec ^ 0x11) data.push(pad);
  // split into blocks, add error correction, interleave
  const { ec: ecLen, groups } = BLOCKS[v - 1]!;
  const blocks: number[][] = [];
  let at = 0;
  for (const [count, len] of groups)
    for (let i = 0; i < count; i++) {
      blocks.push(data.slice(at, at + len));
      at += len;
    }
  const ecs = blocks.map((b) => ecc(b, ecLen));
  const out: number[] = [];
  const maxLen = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) out.push(e[i]!);
  return out;
}

// ── matrix ──────────────────────────────────────────────────────────────────────────────────
function bch(value: number, poly: number, bits: number): number {
  let v = value << bits;
  const top = 31 - Math.clz32(poly);
  while (31 - Math.clz32(v) >= top && v) v ^= poly << (31 - Math.clz32(v) - top);
  return (value << bits) | v;
}

type Grid = { size: number; dark: Uint8Array; fixed: Uint8Array };

function base(v: number): Grid {
  const size = 17 + 4 * v;
  const g: Grid = { size, dark: new Uint8Array(size * size), fixed: new Uint8Array(size * size) };
  const set = (x: number, y: number, d: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    g.dark[y * size + x] = d ? 1 : 0;
    g.fixed[y * size + x] = 1;
  };
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  const al = ALIGN[v - 1]!;
  for (const ay of al)
    for (const ax of al) {
      if ((ax === 6 && ay === 6) || (ax === 6 && ay === al[al.length - 1]) || (ay === 6 && ax === al[al.length - 1])) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  // reserve format areas (filled later) and the dark module
  for (let i = 0; i < 9; i++) {
    if (i === 6) continue; // the timing patterns cross here
    set(8, i, false);
    set(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    set(size - 1 - i, 8, false);
    set(8, size - 1 - i, false);
  }
  set(8, size - 8, true);
  if (v >= 7) {
    const info = bch(v, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const bit = ((info >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, bit);
      set(b, a, bit);
    }
  }
  return g;
}

function place(g: Grid, words: number[]) {
  const { size } = g;
  let bit = 0;
  const total = words.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const x = right - dx;
        const k = y * size + x;
        if (g.fixed[k]) continue;
        const b = bit < total ? (words[bit >>> 3]! >>> (7 - (bit & 7))) & 1 : 0;
        g.dark[k] = b;
        bit++;
      }
    }
    upward = !upward;
  }
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function withMask(g: Grid, m: number): Uint8Array {
  const { size } = g;
  const d = g.dark.slice();
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) if (!g.fixed[y * size + x] && MASKS[m]!(x, y)) d[y * size + x] ^= 1;
  // format information: level M = 00
  const info = bch((0b00 << 3) | m, 0x537, 10) ^ 0x5412;
  const at = (x: number, y: number, b: number) => {
    d[y * size + x] = b;
  };
  for (let i = 0; i < 15; i++) {
    const b = (info >>> i) & 1;
    // around the top-left finder
    if (i < 6) at(8, i, b);
    else if (i < 8) at(8, i + 1, b);
    else if (i === 8) at(7, 8, b);
    else at(14 - i, 8, b);
    // split between the other two finders
    if (i < 8) at(size - 1 - i, 8, b);
    else at(8, size - 15 + i, b);
  }
  return d;
}

function penalty(d: Uint8Array, size: number): number {
  let p = 0;
  const get = (x: number, y: number) => d[y * size + x]!;
  for (let pass = 0; pass < 2; pass++)
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b < size; b++) {
        const cur = pass ? get(a, b) : get(b, a);
        const prev = pass ? get(a, b - 1) : get(b - 1, a);
        if (cur === prev) run++;
        else {
          if (run >= 5) p += run - 2;
          run = 1;
        }
      }
      if (run >= 5) p += run - 2;
    }
  for (let y = 0; y < size - 1; y++)
    for (let x = 0; x < size - 1; x++) {
      const c = get(x, y);
      if (c === get(x + 1, y) && c === get(x, y + 1) && c === get(x + 1, y + 1)) p += 3;
    }
  const pat = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const rev = [...pat].reverse();
  for (let a = 0; a < size; a++)
    for (let b = 0; b + 11 <= size; b++)
      for (const pass of [0, 1]) {
        let m1 = true;
        let m2 = true;
        for (let k = 0; k < 11; k++) {
          const v = pass ? get(a, b + k) : get(b + k, a);
          if (v !== pat[k]) m1 = false;
          if (v !== rev[k]) m2 = false;
        }
        if (m1) p += 40;
        if (m2) p += 40;
      }
  let darkCount = 0;
  for (const v of d) darkCount += v;
  p += Math.floor(Math.abs((darkCount * 100) / (size * size) - 50) / 5) * 10;
  return p;
}

/** The QR matrix for a text (UTF-8, byte mode, level M): rows of booleans (true = dark). */
export function qrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  while (v <= 15 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > capacity(v) * 8) v++;
  if (v > 15) throw new Error("qr: text too long");
  const g = base(v);
  place(g, codewords(bytes, v));
  let best: Uint8Array | null = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const d = withMask(g, m);
    const s = penalty(d, g.size);
    if (s < bestScore) {
      bestScore = s;
      best = d;
    }
  }
  const rows: boolean[][] = [];
  for (let y = 0; y < g.size; y++) rows.push(Array.from(best!.subarray(y * g.size, (y + 1) * g.size), (x) => x === 1));
  return rows;
}

/** An SVG path ("M x y h1 v1 h-1 z" per dark module) for a matrix, with a 4-module quiet zone. */
export function qrPath(m: boolean[][]): { path: string; size: number } {
  const parts: string[] = [];
  m.forEach((row, y) => row.forEach((dark, x) => dark && parts.push(`M${x + 4} ${y + 4}h1v1h-1z`)));
  return { path: parts.join(""), size: m.length + 8 };
}
