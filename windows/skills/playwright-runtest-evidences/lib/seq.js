'use strict';
/**
 * Numbers that never go back (user rule): folders / files numbered by run or creation order keep counting up even when
 * the user deletes earlier or the latest ones — a new folder never takes the number of a deleted one, so nobody mixes
 * up an old and a new run.
 *
 * The highest number ever used per series is kept in a small hidden file next to the testcase file
 * (.runtest-seq.json); next = max(remembered, highest still on disk) + 1.
 *   nextSeq(tcDir, 'bug:TC_001', [1, 2])  → 3 (or more if 3 was used and deleted before)
 */
const fs = require('fs');
const path = require('path');

const FILE = '.runtest-seq.json';

function read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; } }

/** Next number of `key` in folder `dir` (the counter file lives there); `existing` = numbers still on disk. */
// prune: drop the other keys with this prefix (per-minute keys such as result:<ddmm_hhmm> matter only in that minute)
function nextSeq(dir, key, existing = [], { file = FILE, start = 1, prune } = {}) {
  const f = path.join(dir, file);
  const j = read(f);
  if (prune) for (const k of Object.keys(j)) if (k.startsWith(prune) && k !== key) delete j[k];
  const last = Math.max(start - 1, Number(j[key]) || 0, ...existing.map(Number).filter(Number.isFinite));
  const n = last + 1;
  j[key] = n;
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`); } catch (_) { /* best effort */ }
  return n;
}

module.exports = { nextSeq, SEQ_FILE: FILE };
