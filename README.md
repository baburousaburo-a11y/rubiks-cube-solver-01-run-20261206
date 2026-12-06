# Rubik's Cube Solver — make.fun bounty

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A from-scratch implementation of Herbert Kociemba's two-phase algorithm that
solves 10 scrambled 3×3×3 cubes in a single run. Entry for the
[make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

## How it works

- **Phase 1** drives a scrambled cube into the subgroup
  `G1 = <U, D, R2, F2, L2, B2>` (edges and corners oriented, the four UD-slice
  edges back inside the slice); **phase 2** solves inside `G1`.
- Coordinates (corner twist, edge flip, slice-edge positions, corner/edge
  permutations) and pruning tables are built at startup; the search is a
  deterministic depth-first search bounded by a fixed **node budget**,
  never by the wall clock, so two runs on the same set answer byte for byte
  alike.
- A quick first solution (at most 22 moves) is found as a fallback, then
  fixed node-budgeted improvement searches try to shorten it, including the
  same search with another axis playing the role of U/D and on the inverse
  cube. Only a candidate that really solves the cube is accepted, and the
  written solution string is parsed back and replayed as a final integrity
  check.

## Usage

Node 22+, standard library only, no dependencies, no network:

```sh
node main.ts
```

It reads `MAKEFUN_INPUT_DIR/<id>/cube.txt` (54 facelets, Kociemba order
U R F D L B, default `/input`) and writes
`MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`), one
space-separated move string per cube in the half-turn metric.

## Practice result (kit practice set)

| | |
|---|---|
| Score | **700,906** / 1,000,000 (passed 10/10) |
| House baseline (two-phase 1.0.0) | 585,405 |
| Wall time | 14.6 s / 14.7 s of the 60 s budget (two executions) |
| Determinism | L1 regrade reproduced byte for byte |

## License

MIT — see [LICENSE](LICENSE).
