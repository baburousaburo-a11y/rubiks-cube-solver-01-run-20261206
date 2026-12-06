// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// A from-scratch implementation of Herbert Kociemba's two-phase algorithm
// (the idea is standard and public; every line below is written for this
// entry). Phase 1 drives a scrambled cube into the subgroup
// G1 = <U, D, R2, F2, L2, B2> (edges and corners oriented, the four UD-slice
// edges back inside the slice); phase 2 solves inside G1. The search is a
// deterministic depth-first search bounded by a fixed node budget, never by
// the wall clock, so two runs on the same set answer byte for byte alike.
//
// Driver: one run answers all 10 instances. It reads
// MAKEFUN_INPUT_DIR/<id>/cube.txt (54 facelets, Kociemba order U R F D L B)
// and writes MAKEFUN_OUTPUT_DIR/<id>/solution.txt, a space-separated move
// string in the half-turn metric (U, U2, U' each count as one move). A quick
// first solution (at most 22 moves) is found as a fallback, then fixed
// node-budgeted improvement searches try to shorten it, including the same
// search with another axis playing the role of U/D and on the inverse cube;
// the shortest solution that really solves the cube wins.
//
// Usage: node main.ts   (Node >= 22, standard library only, no network)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ moves
// Faces U R F D L B (0..5). A move is face * 3 + power: 0 a clockwise
// quarter turn as seen looking at the face, 1 a half turn, 2 a
// counter-clockwise quarter turn.

const FACES = 'URFDLB';
const SUFFIX = ['', '2', "'"];
export const moveName = (m: number): string => FACES[(m / 3) | 0] + SUFFIX[m % 3];
export const moveFromName = (s: string): number => {
  const f = FACES.indexOf(s[0]);
  return f * 3 + (s.length === 1 ? 0 : s[1] === '2' ? 1 : 2);
};

// The six face turns as cubie permutations with orientation deltas.
// Convention: after the turn, the cubie now at position `to` is the one
// that was at position cp[to], twisted by co[to] (corners) / eo[to] (edges).
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF
// DL DB FR FL BL BR (0..11).
type Turn = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const BASIC: Turn[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], // U
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], // R
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], // F
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], // D
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], // L
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], // B
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Scratch arrays so multiplies allocate nothing.
const _cp = new Array<number>(8);
const _co = new Array<number>(8);
const _ep = new Array<number>(12);
const _eo = new Array<number>(12);

export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube {
    const c = new Cube();
    c.cp = this.cp.slice();
    c.co = this.co.slice();
    c.ep = this.ep.slice();
    c.eo = this.eo.slice();
    return c;
  }
  mulCorners(t: Turn): Cube {
    for (let i = 0; i < 8; i++) {
      _cp[i] = this.cp[t.cp[i]];
      _co[i] = (this.co[t.cp[i]] + t.co[i]) % 3;
    }
    for (let i = 0; i < 8; i++) {
      this.cp[i] = _cp[i];
      this.co[i] = _co[i];
    }
    return this;
  }
  mulEdges(t: Turn): Cube {
    for (let i = 0; i < 12; i++) {
      _ep[i] = this.ep[t.ep[i]];
      _eo[i] = (this.eo[t.ep[i]] + t.eo[i]) % 2;
    }
    for (let i = 0; i < 12; i++) {
      this.ep[i] = _ep[i];
      this.eo[i] = _eo[i];
    }
    return this;
  }
  turn(m: number): Cube {
    const t = BASIC[(m / 3) | 0];
    const n = (m % 3) + 1;
    for (let k = 0; k < n; k++) {
      this.mulCorners(t);
      this.mulEdges(t);
    }
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  solved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  // The facelet string (Kociemba order U R F D L B).
  facelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++)
      for (let n = 0; n < 3; n++)
        out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++)
      for (let n = 0; n < 2; n++)
        out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  // A facelet string names a cube, or null when no real cube looks like it.
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const cube = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex(
        (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      cube.cp[i] = j;
      cube.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      cube.ep[i] = j;
      cube.eo[i] = o;
    }
    if (cube.facelets() !== s) return null;
    return cube;
  }
}

// Facelet slots of each corner / edge, in the net of the kit's cube.mjs
// header: U on top, then L F R B in a row, D below F; each face read row by
// row as seen from outside, U up for the side faces.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ------------------------------------------------------------------ coordinates
// A coordinate ranks a small piece of a cube as one integer. Two pieces
// are ranked this way:
//
//   * the permutation of a chosen set of cubies (corners lo..hi among the
//     8 corner slots, or edges lo..hi among the 12 edge slots): the index
//     is combRank * m! + lehmerRank, where combRank is the rank of the set
//     of slots the cubies occupy in the combinatorial number system
//     (colex order: rank = sum of C(slot, k) over the cubies in ascending
//     slot order, k = 1..m) and lehmerRank is the factorial-number-system
//     rank of the cubies' order in ascending slot order.
//   * twist: the first seven corner twists as a base-3 number (2187);
//     flip: the first eleven edge flips as bits (2048). The last
//     twist/flip follows from the orientation sum, so set() fills it in.
//
// Only the ranked cubies are ever read back, so set() may leave the other
// slots at -1; a move table built from set/get round-trips is still exact
// for the ranked coordinate.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

export class PermCoord {
  readonly slots: number; // 8 corners or 12 edges
  readonly lo: number;
  readonly hi: number;
  readonly m: number; // tracked cubies
  readonly factM: number;
  // When true, the combination rank is taken over reversed positions
  // (slot -> slots-1-slot). For the slice edges this makes the solved
  // cube rank 0: in the solved cube the slice edges sit in the last four
  // slots, whose reversed positions are 0..3. Every coordinate must rank
  // the solved cube as 0, because the pruning tables are built by
  // breadth-first search from index 0.
  readonly flipPos: boolean;
  constructor(slots: number, lo: number, hi: number, flipPos = false) {
    this.slots = slots;
    this.lo = lo;
    this.hi = hi;
    this.m = hi - lo + 1;
    this.factM = FACT[this.m];
    this.flipPos = flipPos;
  }
  get(perm: number[]): number {
    // Tracked cubies in ascending slot order.
    const pairs: [number, number][] = [];
    for (let p = 0; p < this.slots; p++) {
      const v = perm[p];
      if (v >= this.lo && v <= this.hi) pairs.push([p, v]);
    }
    // Combination rank of the (possibly reversed) positions, ascending.
    const qs = pairs
      .map(([p]) => (this.flipPos ? this.slots - 1 - p : p))
      .sort((a, b) => a - b);
    let comb = 0;
    for (let i = 0; i < qs.length; i++) comb += binom(qs[i], i + 1);
    // Lehmer rank of the values in ascending slot order.
    const rest: number[] = [];
    for (let v = this.lo; v <= this.hi; v++) rest.push(v);
    let lehmer = 0;
    for (const [, v] of pairs) {
      const d = rest.indexOf(v);
      lehmer = lehmer * rest.length + d;
      rest.splice(d, 1);
    }
    return comb * this.factM + lehmer;
  }
  set(perm: number[], index: number): void {
    const lehmer = index % this.factM;
    let comb = (index / this.factM) | 0;
    // Unrank the slot set in colex order: the k-th cubie (k = m..1) sits
    // at the largest slot whose binomial coefficient still fits.
    const qs = new Array<number>(this.m);
    for (let k = this.m; k >= 1; k--) {
      let q = k - 1;
      while (binom(q + 1, k) <= comb) q++;
      qs[k - 1] = q;
      comb -= binom(q, k);
    }
    const pos = qs
      .map((q) => (this.flipPos ? this.slots - 1 - q : q))
      .sort((a, b) => a - b);
    // Unrank the order from the factorial number system.
    const rest: number[] = [];
    for (let v = this.lo; v <= this.hi; v++) rest.push(v);
    const vals = new Array<number>(this.m);
    let r = lehmer;
    for (let i = this.m - 1; i >= 0; i--) {
      const f = FACT[i];
      const d = (r / f) | 0;
      r -= d * f;
      vals[this.m - 1 - i] = rest.splice(d, 1)[0];
    }
    for (let i = 0; i < this.slots; i++) perm[i] = -1;
    for (let i = 0; i < this.m; i++) perm[pos[i]] = vals[i];
  }
}

const twistCoord = {
  get(c: Cube): number {
    let v = 0;
    for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
    return v;
  },
  set(c: Cube, v: number): void {
    let parity = 0;
    for (let i = 6; i >= 0; i--) {
      const o = v % 3;
      v = (v / 3) | 0;
      c.co[i] = o;
      parity += o;
    }
    c.co[7] = (3 - (parity % 3)) % 3;
  },
};
const flipCoord = {
  get(c: Cube): number {
    let v = 0;
    for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
    return v;
  },
  set(c: Cube, v: number): void {
    let parity = 0;
    for (let i = 10; i >= 0; i--) {
      const o = v % 2;
      v = (v / 2) | 0;
      c.eo[i] = o;
      parity += o;
    }
    c.eo[11] = (2 - (parity % 2)) % 2;
  },
};

const COORD = {
  twist: twistCoord,
  flip: flipCoord,
  urfToDlf: new PermCoord(8, 0, 5),
  urToUl: new PermCoord(12, 0, 2),
  ubToDf: new PermCoord(12, 3, 5),
  urToDf: new PermCoord(12, 0, 5),
  // Reversed positions: the solved cube ranks 0 (see PermCoord).
  frToBr: new PermCoord(12, 8, 11, true),
};

function cornerParity(c: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FR = 11880;
const N_SLICE = 495; // 11880 / 24: where the four UD-slice edges sit
const N_URF = 20160;
const N_UR = 20160;
const N_URUL = 1320;
const N_UBDF = 1320;
// With reversed slice positions, the slice coordinate is 0 exactly when
// the slice edges sit in the slice (slots 8..11), so a G1 state's FRtoBR
// coordinate is just the order of the four slice edges (0..23).
const G1_FR_BASE = 0;

// Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face f: never the same face twice running,
// and opposite faces only in the order U D, R L, F B (the other order
// names the same sequences, so dropping it loses nothing).
function nextMoves(moves: number[]): number[][] {
  const out: number[][] = [];
  for (let last = 0; last <= 6; last++) {
    const list: number[] = [];
    for (const m of moves) {
      const f = (m / 3) | 0;
      if (last === 6 || (f !== last && f !== last - 3)) list.push(m);
    }
    out.push(list);
  }
  return out;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const NEXT1 = nextMoves(ALL_MOVES);
const NEXT2 = nextMoves(MOVES2);

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  fr: Int32Array;
  urf: Int32Array;
  ur: Int32Array;
  urul: Int32Array;
  ubdf: Int32Array;
  merge: Int32Array;
  p1Flip: Int8Array;
  p1Twist: Int8Array;
  p2Urf: Int8Array;
  p2Ur: Int8Array;
}

function buildMoveTable(
  coord: { get(c: Cube): number; set(c: Cube, v: number): void } | PermCoord,
  size: number,
  corners: boolean,
): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const get = (c: Cube): number =>
    coord instanceof PermCoord ? coord.get(corners ? c.cp : c.ep) : coord.get(c);
  const set = (c: Cube, v: number): void => {
    if (coord instanceof PermCoord) coord.set(corners ? c.cp : c.ep, v);
    else coord.set(c, v);
  };
  const mul = (c: Cube, t: Turn): void => {
    if (corners) c.mulCorners(t);
    else c.mulEdges(t);
  };
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        mul(cube, BASIC[j]);
        table[i * 18 + j * 3 + k] = get(cube);
      }
      mul(cube, BASIC[j]); // fourth turn restores the starting cube
    }
  }
  return table;
}

// Breadth-first distances from state 0 over `size` states, following
// `moves` with the transition `next`. Queue-based, linear in states*moves.
function buildPruning(size: number, moves: number[], next: (i: number, m: number) => number): Int8Array {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i];
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (dist[j] < 0) {
        dist[j] = d + 1;
        queue[tail++] = j;
      }
    }
  }
  return dist;
}

export function buildTables(): Tables {
  const t = {} as Tables;
  t.twist = buildMoveTable(COORD.twist, N_TWIST, true);
  t.flip = buildMoveTable(COORD.flip, N_FLIP, false);
  t.fr = buildMoveTable(COORD.frToBr, N_FR, false);
  t.urf = buildMoveTable(COORD.urfToDlf, N_URF, true);
  t.ur = buildMoveTable(COORD.urToDf, N_UR, false);
  t.urul = buildMoveTable(COORD.urToUl, N_URUL, false);
  t.ubdf = buildMoveTable(COORD.ubToDf, N_UBDF, false);
  // Merge table: inside G1 the six non-slice edges sit in slots 0..7, so
  // the (URtoUL, UBtoDF) pair (each < 336 there) combines into one URtoDF
  // index (< 20160). Built by placing both triples on one cube and
  // ranking the result.
  t.merge = new Int32Array(336 * 336);
  {
    const a = new Cube();
    const b = new Cube();
    for (let x = 0; x < 336; x++) {
      for (let y = 0; y < 336; y++) {
        COORD.urToUl.set(a.ep, x);
        COORD.ubToDf.set(b.ep, y);
        let bad = false;
        for (let i = 0; i < 8; i++) {
          if (a.ep[i] !== -1) {
            if (b.ep[i] !== -1) {
              bad = true;
              break;
            }
            b.ep[i] = a.ep[i];
          }
        }
        t.merge[x * 336 + y] = bad ? -1 : COORD.urToDf.get(b.ep);
      }
    }
  }
  // Phase 1: distance to G1, the tighter of the (flip, slice) and
  // (twist, slice) tables; index = coordinate * 495 + slice. The slice
  // transition is read off a representative state with slice-edge order 0:
  // which slots the slice edges occupy after a move depends only on which
  // slots they occupied before, not on their order.
  t.p1Flip = buildPruning(N_SLICE * N_FLIP, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return t.flip[flip * 18 + m] * N_SLICE + ((t.fr[slice * 24 * 18 + m] / 24) | 0);
  });
  t.p1Twist = buildPruning(N_SLICE * N_TWIST, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return t.twist[twist * 18 + m] * N_SLICE + ((t.fr[slice * 24 * 18 + m] / 24) | 0);
  });
  // Phase 2: distance to solved inside G1, the tighter of the two tables;
  // index = (coordinate * 24 + slice-edge order) * 2 + corner parity.
  // The slice-edge order transition is read off the G1 representative
  // state (slice edges in the slice, in that order): phase-2 moves keep
  // them in the slice, so the result stays at G1_FR_BASE + new order.
  const p2next = (urfTable: Int32Array) => (i: number, m: number): number => {
    const parity = i % 2;
    const order = ((i / 2) | 0) % 24;
    const c = (i / 2 / 24) | 0;
    const frNext = t.fr[(G1_FR_BASE + order) * 18 + m] - G1_FR_BASE;
    const nextParity = m % 3 === 1 ? parity : parity ^ 1;
    return (urfTable[c * 18 + m] * 24 + frNext) * 2 + nextParity;
  };
  t.p2Urf = buildPruning(24 * N_URF * 2, MOVES2, p2next(t.urf));
  t.p2Ur = buildPruning(24 * N_UR * 2, MOVES2, p2next(t.ur));
  return t;
}

// ------------------------------------------------------------------ search
// Two-phase depth-first search over the tables above. `budget` counts
// search nodes (phase-1 and phase-2 calls together); the search is
// deterministic in the budget, so the same cube and budget always give the
// same answer. With `firstOnly` it stops at the first solution of at most
// maxLength moves; otherwise it keeps the shortest solution found within
// the budget. Returns move numbers, or null when none fits maxLength.

export class TwoPhase {
  readonly t: Tables;
  readonly path = new Int8Array(64);
  private spent = 0;
  private budget = 0;
  private stop = false;
  private firstOnly = false;
  private best: number[] | null = null;
  private bestLen = 0;
  // Starting coordinates of the cube under search.
  private flip0 = 0;
  private twist0 = 0;
  private fr0 = 0;
  private urf0 = 0;
  private urul0 = 0;
  private ubdf0 = 0;
  private parity0 = 0;

  constructor(t: Tables) {
    this.t = t;
  }

  // Nodes spent by the most recent solve() call (diagnostic).
  get nodesSpent(): number {
    return this.spent;
  }

  solve(cube: Cube, maxLength: number, budget: number, firstOnly: boolean): number[] | null {
    this.flip0 = COORD.flip.get(cube);
    this.twist0 = COORD.twist.get(cube);
    this.fr0 = COORD.frToBr.get(cube.ep);
    this.urf0 = COORD.urfToDlf.get(cube.cp);
    this.urul0 = COORD.urToUl.get(cube.ep);
    this.ubdf0 = COORD.ubToDf.get(cube.ep);
    this.parity0 = cornerParity(cube);
    this.spent = 0;
    this.budget = budget;
    this.stop = false;
    this.firstOnly = firstOnly;
    this.best = null;
    this.bestLen = maxLength + 1;
    const slice0 = (this.fr0 / 24) | 0;
    for (let d1 = 0; d1 < this.bestLen && !this.stop; d1++) {
      this.phase1(0, d1, this.flip0, this.twist0, slice0, 6);
    }
    return this.best;
  }

  // Distance to G1 from (flip, twist, slice): the tighter of the two
  // phase-1 pruning tables. An unreachable entry (-1) can only come from
  // a state no real cube is in; it is read as 0 so the search never
  // prunes on a table gap.
  private dist1(flip: number, twist: number, slice: number): number {
    const a = this.t.p1Flip[N_SLICE * flip + slice];
    const b = this.t.p1Twist[N_SLICE * twist + slice];
    return Math.max(a < 0 ? 0 : a, b < 0 ? 0 : b);
  }

  // Distance to solved inside G1. `fr` is a G1 state's full FRtoBR
  // coordinate, so fr - G1_FR_BASE is the slice-edge order (0..23).
  private dist2(ur: number, urf: number, fr: number, parity: number): number {
    const order = fr - G1_FR_BASE;
    const a = this.t.p2Ur[(ur * 24 + order) * 2 + parity];
    const b = this.t.p2Urf[(urf * 24 + order) * 2 + parity];
    return Math.max(a < 0 ? 0 : a, b < 0 ? 0 : b);
  }

  private phase2(depth: number, togo: number, ur: number, urf: number, fr: number, parity: number, last: number): boolean {
    if (++this.spent > this.budget) {
      this.stop = true;
      return false;
    }
    if (togo === 0) return this.dist2(ur, urf, fr, parity) === 0;
    if (this.dist2(ur, urf, fr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      this.path[depth] = m;
      if (
        this.phase2(
          depth + 1,
          togo - 1,
          this.t.ur[ur * 18 + m],
          this.t.urf[urf * 18 + m],
          this.t.fr[fr * 18 + m],
          m % 3 === 1 ? parity : parity ^ 1,
          (m / 3) | 0,
        )
      )
        return true;
      if (this.stop) return false;
    }
    return false;
  }

  private startPhase2(d1: number): void {
    let urf = this.urf0;
    let fr = this.fr0;
    let parity = this.parity0;
    let urul = this.urul0;
    let ubdf = this.ubdf0;
    for (let i = 0; i < d1; i++) {
      const m = this.path[i];
      urf = this.t.urf[urf * 18 + m];
      fr = this.t.fr[fr * 18 + m];
      parity = m % 3 === 1 ? parity : parity ^ 1;
      urul = this.t.urul[urul * 18 + m];
      ubdf = this.t.ubdf[ubdf * 18 + m];
    }
    // Inside G1 both halves are < 336, so the merge gives the URtoDF index.
    const ur = this.t.merge[urul * 336 + ubdf];
    if (ur < 0) return;
    const last = d1 === 0 ? 6 : (this.path[d1 - 1] / 3) | 0;
    const d2min = this.dist2(ur, urf, fr, parity);
    for (let d2 = d2min; d1 + d2 < this.bestLen; d2++) {
      if (this.phase2(d1, d2, ur, urf, fr, parity, last)) {
        this.best = Array.from(this.path.subarray(0, d1 + d2));
        this.bestLen = d1 + d2;
        if (this.firstOnly) this.stop = true;
        return;
      }
      if (this.stop) return;
    }
  }

  private phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++this.spent > this.budget) {
      this.stop = true;
      return;
    }
    if (togo === 0) {
      if (this.dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[this.path[depth - 1]])) {
        this.startPhase2(depth);
      }
      return;
    }
    if (this.dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      this.path[depth] = m;
      this.phase1(
        depth + 1,
        togo - 1,
        this.t.flip[flip * 18 + m],
        this.t.twist[twist * 18 + m],
        (this.t.fr[slice * 24 * 18 + m] / 24) | 0,
        (m / 3) | 0,
      );
      if (this.stop) return;
    }
  }
}

// ------------------------------------------------------------------ frames
// Whole-cube rotations, built from 3D sticker coordinates (x right, y up,
// z toward the viewer). Rotating the cube turns another axis into the U/D
// axis, so the same two-phase search explores a different family of
// solutions. A rotation maps every face letter to another; a solution of
// the rotated cube maps back move by move, power unchanged.

const SLOT_POS: number[][] = [];
const SLOT_NRM: number[][] = [];
{
  for (let idx = 0; idx < 54; idx++) {
    const f = (idx / 9) | 0;
    const r = ((idx % 9) / 3) | 0;
    const c = idx % 3;
    switch (f) {
      case 0: SLOT_POS.push([c - 1, 1, r - 1]); SLOT_NRM.push([0, 1, 0]); break; // U
      case 1: SLOT_POS.push([1, 1 - r, 1 - c]); SLOT_NRM.push([1, 0, 0]); break; // R
      case 2: SLOT_POS.push([c - 1, 1 - r, 1]); SLOT_NRM.push([0, 0, 1]); break; // F
      case 3: SLOT_POS.push([c - 1, -1, 1 - r]); SLOT_NRM.push([0, -1, 0]); break; // D
      case 4: SLOT_POS.push([-1, 1 - r, c - 1]); SLOT_NRM.push([-1, 0, 0]); break; // L
      default: SLOT_POS.push([1 - c, 1 - r, -1]); SLOT_NRM.push([0, 0, -1]); break; // B
    }
  }
}
const SLOT_KEY = new Map<string, number>(
  SLOT_POS.map((p, i) => [p.join(',') + '|' + SLOT_NRM[i].join(','), i]),
);
function matVec(M: number[][], v: number[]): number[] {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}
function faceFromNormal(n: number[]): string {
  if (n[0] === 1) return 'R';
  if (n[0] === -1) return 'L';
  if (n[1] === 1) return 'U';
  if (n[1] === -1) return 'D';
  if (n[2] === 1) return 'F';
  return 'B';
}

type Rotation = { perm: number[]; faceMap: Record<string, string> };
function makeRotation(M: number[][]): Rotation {
  // Transpose = inverse for a rotation matrix: the sticker now at slot i
  // is the one that was at the slot whose position/normal M^-1 maps to i.
  const Mt = [
    [M[0][0], M[1][0], M[2][0]],
    [M[0][1], M[1][1], M[2][1]],
    [M[0][2], M[1][2], M[2][2]],
  ];
  const perm = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    const p = matVec(Mt, SLOT_POS[i]);
    const n = matVec(Mt, SLOT_NRM[i]);
    perm[i] = SLOT_KEY.get(p.join(',') + '|' + n.join(','))!;
  }
  const faceMap: Record<string, string> = {};
  for (const [letter, nrm] of [
    ['U', [0, 1, 0]],
    ['D', [0, -1, 0]],
    ['R', [1, 0, 0]],
    ['L', [-1, 0, 0]],
    ['F', [0, 0, 1]],
    ['B', [0, 0, -1]],
  ] as const) {
    faceMap[letter] = faceFromNormal(matVec(M, nrm));
  }
  return { perm, faceMap };
}
// Rx: quarter turn about the R axis (U -> F, F -> D, D -> B, B -> U), so
// the F/B axis becomes the U/D axis. Rz: quarter turn about the F axis
// (R -> U, U -> L), so the L/R axis becomes the U/D axis.
export const ROT_X = makeRotation([
  [1, 0, 0],
  [0, 0, -1],
  [0, 1, 0],
]);
export const ROT_Z = makeRotation([
  [0, -1, 0],
  [1, 0, 0],
  [0, 0, 1],
]);

export function rotateFacelets(s: string, rot: Rotation): string {
  // Move every sticker to its rotated slot, then rename its letter by the
  // face map, so the centres read U R F D L B again: the same physical
  // cube seen in a rotated reference frame.
  return rot.perm.map((j) => rot.faceMap[s[j]]).join('');
}
export function unrotateMoveName(name: string, rot: Rotation): string {
  const inv: Record<string, string> = {};
  for (const [k, v] of Object.entries(rot.faceMap)) inv[v] = k;
  return inv[name[0]] + name.slice(1);
}

// The inverse cube: undoing a cube's moves solves the inverse, and vice
// versa, so a solution S of the inverse gives S^-1 (reversed, each move
// inverted) for the cube itself. Two-phase searches the inverse's family.
export function invertCube(c: Cube): Cube {
  const out = new Cube();
  for (let i = 0; i < 8; i++) {
    out.cp[c.cp[i]] = i;
    out.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    out.ep[c.ep[i]] = i;
    out.eo[c.ep[i]] = c.eo[i];
  }
  return out;
}
export function invertMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const p = m % 3;
    out.push(p === 1 ? m : ((m / 3) | 0) * 3 + (2 - p));
  }
  return out;
}

// ------------------------------------------------------------------ driver
// Node budgets are fixed counts (deterministic), never wall-clock cuts.
const NODES_FIRST = 2000000; // fallback: first solution, at most 22 moves
const NODES_FRAME = 4000000; // improvement search per frame
const NODES_LAST_RESORT = 10000000;
const STOP_AT = 17; // stop trying frames once the best is this short
const FRAMES: { rot: Rotation | null; inv: boolean }[] = [
  { rot: null, inv: false },
  { rot: ROT_X, inv: false },
  { rot: ROT_Z, inv: false },
  { rot: null, inv: true },
  { rot: ROT_X, inv: true },
  { rot: ROT_Z, inv: true },
];

// Integrity check on the exact bytes that will be written: parse the
// solution string back and replay it on the cube. A slip in
// serialisation would otherwise ship a solution that does not solve it.
function serializesToSolution(text: string, cube: Cube): boolean {
  const moves: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    if (!/^[URFDLB][2']?$/.test(tok)) return false;
    moves.push(moveFromName(tok));
  }
  const check = cube.clone();
  check.apply(moves);
  return check.solved();
}

function solveCube(facelets: string, solver: TwoPhase): string {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) return '';
  let best: number[] | null = null;
  // Only a candidate that really solves this cube is ever accepted.
  const consider = (moves: number[] | null): void => {
    if (moves === null) return;
    if (best !== null && moves.length >= best.length) return;
    const check = cube.clone();
    check.apply(moves);
    if (check.solved()) best = moves;
  };
  consider(solver.solve(cube, 22, NODES_FIRST, true));
  for (const frame of FRAMES) {
    if (best !== null && best.length <= STOP_AT) break;
    let target = cube;
    let frameFacelets = facelets;
    if (frame.rot) {
      frameFacelets = rotateFacelets(facelets, frame.rot);
      const rotated = Cube.fromFacelets(frameFacelets);
      if (rotated === null) continue;
      target = rotated;
    }
    if (frame.inv) target = invertCube(target);
    const found = solver.solve(target, best === null ? 22 : best.length - 1, NODES_FRAME, false);
    if (found === null) continue;
    let moves = found;
    if (frame.inv) moves = invertMoves(moves);
    if (frame.rot) {
      moves = moves.map((m) => moveFromName(unrotateMoveName(moveName(m), frame.rot!)));
    }
    consider(moves);
  }
  if (best === null) consider(solver.solve(cube, 22, NODES_LAST_RESORT, true));
  if (best === null) return '';
  const text = best.map(moveName).join(' ');
  return serializesToSolution(text, cube) ? text : '';
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TABLES = buildTables();
const SOLVER = new TwoPhase(TABLES);
for (const id of readdirSync(INPUT).sort()) {
  let text = '';
  try {
    const facelets = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    text = solveCube(facelets, SOLVER);
  } catch (err) {
    process.stderr.write(`error on ${id}: ${String(err)}\n`);
    text = '';
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), text + '\n');
}
