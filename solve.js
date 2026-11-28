// Id-hashed Myers on typed arrays — a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly what makefun-diff 1.0.0 returns for { old, new }:
// the same patch, byte for byte. It is a faithful port of the reference
// (vendor/makefun-diff/index.js, make.fun's own code, derived from jsdiff
// 9.0.0's Myers line diff): the same line splitting, the same common
// prefix/suffix trim, the same greedy Myers search with the same
// deletion-preferred tie-break, and the same patch formatting.
//
// What is faster, and only that:
//   1. Every distinct line is interned once per case to an integer id, so
//      all comparisons inside the search are integer comparisons.
//   2. The search keeps its wavefront in typed arrays (one small Int32Array
//      per depth, diagonal k at index k + d + 2, padded with -1), instead of
//      one linked-list path object per diagonal, so nothing is allocated
//      inside the search loop.
//   3. The edit script is rebuilt from the recorded wavefronts by walking
//      the depths back down, instead of carrying a history on every path.
//
// Nothing about the result changes: the wavefront values, the choice at
// every (depth, diagonal) and the snake-following are the reference's own,
// so the script found is the reference's first path to both ends.
//
// Positions are kept as counts, not last indices: s is old lines consumed,
// t = s - k is new lines consumed. A stored s of -1 means no path reached
// that diagonal at that depth. The reference's choice, in these terms: a
// deletion from diagonal k - 1 scores sMinus (its old position after the
// edit) and an insertion from diagonal k + 1 scores sPlus - 1, the deletion
// winning ties; the winner's new s is its score + 1. A move scores -2 when
// it has no line left to take.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(`${parts[i]}\n`);
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/**
 * The middle lines of both texts, interned to integer ids through one map,
 * so one id means one distinct line and every comparison below is on ints.
 * `a` and `b` are the texts' tokenized lines; the middles are [alo, ahi)
 * and [blo, bhi).
 */
function intern(a, alo, ahi, b, blo, bhi) {
  const ids = new Map();
  const A = new Int32Array(ahi - alo);
  const B = new Int32Array(bhi - blo);
  let next = 0;
  for (let i = alo; i < ahi; i++) {
    const s = a[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
    }
    A[i - alo] = id;
  }
  for (let j = blo; j < bhi; j++) {
    const s = b[j];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
    }
    B[j - blo] = id;
  }
  return [A, B];
}

/**
 * The runs of the reference's edit script of A into B: [{ kind, count }],
 * in order. A and B are the interned middles (Int32Array of line ids).
 *
 * The search is the reference's: for d = 0, 1, 2, ... edits and each
 * diagonal k = x - y from -d to d in steps of 2, the furthest point a path
 * of d edits reaches on k is one old line past the furthest (d-1)-point on
 * diagonal k - 1 (a deletion) or one new line past the furthest (d-1)-point
 * on diagonal k + 1 (an insertion), whichever lies further into the old
 * text, and the deletion when both reach the same point; a move past the
 * end of either text is no candidate, and no edge diagonal is pruned. From
 * that point the path follows every run of equal lines as far as it goes.
 * The first path to reach both ends is the script.
 *
 * The wavefront of every depth is kept (Vs[d], diagonal k at index
 * k + d + 2, the two outer slots -1), so the script can be walked back
 * down exactly: at each depth the point after the edit is read off the
 * previous depth's wavefront, so the kept run between two edits is the
 * difference of two recorded positions, never a re-walked snake that could
 * overshoot the edit.
 */
function myersRuns(A, B) {
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) return [];

  const Vs = [];
  // Depth 0: the snake from (0, 0) along diagonal 0.
  let s = 0;
  while (s < n && s < m && A[s] === B[s]) s++;
  const v0 = new Int32Array(5);
  v0[0] = -1;
  v0[2] = s;
  v0[4] = -1;
  Vs[0] = v0;
  if (s >= n && s >= m) return [];

  let D = -1;
  for (let d = 1; ; d++) {
    const pv = Vs[d - 1];
    const cv = new Int32Array(2 * d + 5);
    cv[0] = -1;
    cv[2 * d + 4] = -1;
    Vs[d] = cv;
    for (let k = -d, j = 0; k <= d; k += 2, j += 2) {
      const sMinus = pv[j];
      const sPlus = pv[j + 2];
      // The reference's bounds: a deletion needs an old line left to take,
      // an insertion a new line left to take. -2 marks no candidate.
      const dScore = sMinus >= 0 && sMinus < n ? sMinus : -2;
      const iScore = sPlus >= 0 && sPlus - 1 - k < m ? sPlus - 1 : -2;
      // The reference's tie-break: further into the old text wins, and the
      // deletion wins when both reach the same point.
      let ns = dScore >= iScore ? dScore + 1 : iScore + 1;
      if (ns < 0) {
        cv[j + 2] = -1;
        continue;
      }
      while (ns < n && ns - k < m && A[ns] === B[ns - k]) ns++;
      cv[j + 2] = ns;
      if (ns >= n && ns - k >= m) {
        D = d;
        break;
      }
    }
    if (D !== -1) break;
  }

  // Walk back down from (D, k = n - m, s = n). At each depth the predecessor
  // is the same one the forward pass chose: the recorded (d-1)-values decide
  // the edit, and the point after the edit is read off them, so the kept run
  // is exactly the snake the forward pass followed.
  const rev = [];
  let d = D;
  let k = n - m;
  let cs = n;
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  while (d > 0) {
    const pv = Vs[d - 1];
    const sMinus = pv[k + d];
    const sPlus = pv[k + d + 2];
    const dScore = sMinus >= 0 && sMinus < n ? sMinus : -2;
    const iScore = sPlus >= 0 && sPlus - 1 - k < m ? sPlus - 1 : -2;
    let del;
    let s0;
    if (dScore >= iScore) {
      del = true;
      s0 = dScore + 1;
    } else {
      del = false;
      s0 = iScore + 1;
    }
    push(KEEP, cs - s0);
    push(del ? DELETE : INSERT, 1);
    cs = del ? sMinus : sPlus;
    k = del ? k - 1 : k + 1;
    d--;
  }
  // Depth 0's snake, from (0, 0) to (cs, cs).
  push(KEEP, cs);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const [A, B] = intern(a, prefix, n - suffix, b, prefix, m - suffix);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(A, B));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
