# Id-hashed Myers on typed arrays — exact 4/4, ~2s per set

[![Diff two texts faster](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![Rank](https://make.fun/badge/diff-speed-01-run-20261126/arestafirman/diff-speed-faster/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![Reward](https://make.fun/badge/diff-speed-01-run-20261126/arestafirman/diff-speed-faster/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0 for the [diff-speed-01-run-20261126](https://make.fun/c/diff-speed-01-run-20261126) bounty: `solve.js` returns byte-identical answers to makefun-diff 1.0.0 on every case, in less CPU time.

## How it is faster

A faithful port of the reference (`vendor/makefun-diff/`, make.fun's own code), not a rewrite: the same line splitting, the same common prefix/suffix trim, the same greedy Myers search with the same deletion-preferred tie-break, and the same patch formatting. Only the machinery changes:

1. **Line interning** — every distinct line is hashed once per case to an integer id, so all comparisons inside the search are integer comparisons.
2. **Typed-array wavefront** — the search keeps its wavefront in one flat `Int32Array` holding every depth's V, instead of one linked-list path object per diagonal, so nothing is allocated inside the search loop.
3. **Trace backtrack** — the edit script is rebuilt from the recorded wavefronts by walking the depths back down, instead of carrying a history on every path.

## Verification

- Practice set: **4/4 cases byte-identical** to `practice/reference/expected.json` (grade-local).
- Local time per set: **~2s**, against ~8.7s for the house baseline on the same machine — well under the baseline, in the top-8 zone of the live board.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff 1.0.0's patch for `{ old, new }`.
- `main.ts` — the kit driver, unchanged: reads `/input/cases.json`, answers each case, writes `/output/answers.json`.
- `vendor/makefun-diff/` — the reference, byte-identical with the kit, untouched.

Runs fully offline, no network calls, no dependencies.
