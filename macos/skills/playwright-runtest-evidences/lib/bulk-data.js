'use strict';
/**
 * Bulk test data: many rows at once (pagination, search, sort, export, performance of lists…).
 *
 * Every text value STARTS with "VL Test" followed by readable English words (like the data created in the CMS), e.g.
 *   title  "VL Test Golden Harbor Update 001"      person "VL Test Emma Brown 001"
 *   sentence "VL Test The spring order arrived at the north warehouse."
 *   email  "vltest.emma.brown.001.k7q2@example.com"  code "VLTEST-K7Q2-001"
 * Each run uses its own word order and a short run code (in emails / codes), so values do not clash with the rows of
 * earlier runs (unique columns). The rows are NOT deleted afterwards: they stay for tracing the evidence later.
 *
 *   const rows = makeRows(120, { title: 'title', author: 'person', email: 'email', body: 'sentence', status: 'PUBLISHED',
 *                                price: 'int:100-999', published_at: 'now', note: (i, w) => `${w.title(i)} note` });
 * Field spec: 'title' | 'person' | 'name' | 'company' | 'sentence' | 'paragraph' | 'email' | 'code' | 'url' | 'phone' |
 *   'int:a-b' | 'decimal:a-b' | 'bool' | 'now' | 'date' (spread over the last 30 days) | 'seq' (1..n) |
 *   'pick:A|B|C' (cycled) | any other string / number / null = constant | (i, w, row) => value.
 */

const PREFIX = 'VL Test';
const ADJ = ['Golden', 'Silver', 'Quiet', 'Bright', 'Gentle', 'Rapid', 'Clever', 'Brave', 'Calm', 'Lucky', 'Sunny', 'Fresh',
  'Royal', 'Modern', 'Classic', 'Happy', 'Smart', 'Simple', 'Swift', 'Warm', 'Bold', 'Clear', 'Grand', 'Noble'];
const NOUN = ['Harbor', 'Garden', 'River', 'Valley', 'Bridge', 'Forest', 'Market', 'Station', 'Island', 'Meadow', 'Summit',
  'Avenue', 'Lantern', 'Compass', 'Harvest', 'Horizon', 'Orchard', 'Canyon', 'Beacon', 'Village', 'Lake', 'Tower'];
const TOPIC = ['Update', 'Campaign', 'Notice', 'Report', 'Guide', 'Event', 'Offer', 'Review', 'Story', 'Plan', 'Release',
  'Workshop', 'Survey', 'Promotion', 'Announcement', 'Checklist'];
const FIRST = ['Emma', 'Liam', 'Olivia', 'Noah', 'Ava', 'Ethan', 'Sophia', 'Lucas', 'Mia', 'Mason', 'Amelia', 'Logan',
  'Harper', 'James', 'Ella', 'Henry', 'Grace', 'Jack', 'Chloe', 'Daniel', 'Lily', 'Owen', 'Zoe', 'Ryan'];
const LAST = ['Brown', 'Smith', 'Johnson', 'Taylor', 'Wilson', 'Clark', 'Walker', 'Hall', 'Young', 'King', 'Wright', 'Green',
  'Baker', 'Adams', 'Nelson', 'Carter', 'Mitchell', 'Turner', 'Parker', 'Evans', 'Collins', 'Stewart'];
const SUBJ = ['The spring order', 'Our new member', 'The weekly report', 'The delivery team', 'A loyal customer', 'The store manager',
  'The summer campaign', 'The support ticket', 'The monthly invoice', 'The product sample'];
const VERB = ['arrived at', 'was sent to', 'was approved by', 'was checked at', 'was shared with', 'was moved to', 'was reviewed by'];
const OBJ = ['the north warehouse', 'the city office', 'the sales team', 'the main branch', 'the new partner', 'the head office',
  'the local shop', 'the review board', 'the east depot', 'the service desk'];

// small deterministic PRNG so one run is reproducible from its seed
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }

function words({ seed = Date.now(), prefix = PREFIX, runCode } = {}) {
  const r = rng(seed);
  const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const A = shuffle(ADJ); const N = shuffle(NOUN); const T = shuffle(TOPIC); const F = shuffle(FIRST); const L = shuffle(LAST);
  const S = shuffle(SUBJ); const V = shuffle(VERB); const O = shuffle(OBJ);
  const code = runCode || Math.floor(r() * 36 ** 4).toString(36).padStart(4, '0').toUpperCase();
  const at = (arr, i, k = 1) => arr[Math.floor(i / k) % arr.length];
  const pad = (i, n) => String(i + 1).padStart(Math.max(3, String(n).length), '0');
  const w = {
    prefix, runCode: code,
    no: (i, n = 999) => pad(i, n),
    title: (i, n) => `${prefix} ${at(A, i)} ${at(N, i, A.length)} ${at(T, i)} ${pad(i, n)}`,
    person: (i, n) => `${prefix} ${at(F, i)} ${at(L, i, F.length)} ${pad(i, n)}`,
    first: (i) => at(F, i), last: (i) => at(L, i, F.length),
    company: (i, n) => `${prefix} ${at(A, i)} ${at(N, i, A.length)} Company ${pad(i, n)}`,
    sentence: (i) => `${prefix} ${at(S, i)} ${at(V, i)} ${at(O, i, V.length)}.`,
    paragraph: (i) => `${prefix} ${at(S, i)} ${at(V, i)} ${at(O, i, V.length)}. ${at(S, i + 3)} ${at(V, i + 2)} ${at(O, i + 5)}. Everything looks good for the next step.`,
    email: (i, n) => `vltest.${at(F, i).toLowerCase()}.${at(L, i, F.length).toLowerCase()}.${pad(i, n)}.${code.toLowerCase()}@example.com`,
    code: (i, n) => `VLTEST-${code}-${pad(i, n)}`,
    url: (i, n) => `https://example.com/vl-test/${at(A, i).toLowerCase()}-${at(N, i, A.length).toLowerCase()}-${pad(i, n)}`,
    phone: (i) => `090${String(1000000 + ((i * 7919) % 9000000)).padStart(7, '0')}`,
  };
  return { w, r };
}

const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/** Build `count` rows from a field spec. Returns { rows, runCode, seed }. */
function makeRows(count, fields, { seed = Date.now(), prefix = PREFIX, runCode } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new Error('bulk data: count must be a positive integer');
  if (!fields || typeof fields !== 'object' || !Object.keys(fields).length) throw new Error('bulk data: give the fields, e.g. { title: "title", status: "PUBLISHED" }');
  const { w, r } = words({ seed, prefix, runCode });
  const now = new Date();
  const rows = [];
  for (let i = 0; i < count; i++) {
    const row = {};
    for (const [col, spec] of Object.entries(fields)) {
      let v;
      if (typeof spec === 'function') v = spec(i, w, row);
      else if (typeof spec !== 'string') v = spec;
      else if (spec in w && typeof w[spec] === 'function' && !['first', 'last', 'no'].includes(spec)) v = w[spec](i, count);
      else if (spec === 'name') v = w.person(i, count);
      else if (spec === 'seq') v = i + 1;
      else if (spec === 'bool') v = i % 2 === 0;
      else if (spec === 'now') v = stamp(now);
      else if (spec === 'date') v = stamp(new Date(now.getTime() - Math.floor(r() * 30 * 86400000)));
      else if (/^int:\d+-\d+$/.test(spec)) { const [a, b] = spec.slice(4).split('-').map(Number); v = a + Math.floor(r() * (b - a + 1)); }
      else if (/^decimal:[\d.]+-[\d.]+$/.test(spec)) { const [a, b] = spec.slice(8).split('-').map(Number); v = Math.round((a + r() * (b - a)) * 100) / 100; }
      else if (spec.startsWith('pick:')) { const opts = spec.slice(5).split('|'); v = opts[i % opts.length]; }
      else v = spec;
      row[col] = v;
    }
    rows.push(row);
  }
  return { rows, runCode: w.runCode, seed, prefix };
}

/** Does at least one text column of every row start with the prefix? (rule: bulk rows must be recognisable) */
function tagged(rows, prefix = PREFIX) {
  const p = prefix.toLowerCase().replace(/\s+/g, '');
  return rows.every((row) => Object.values(row).some((v) => typeof v === 'string' && v.toLowerCase().replace(/[\s._-]+/g, '').startsWith(p)));
}

/** A connection / host that looks like production → never insert. */
const PROD = /(^|[^a-z])(prod|production|prd|live)([^a-z]|$)/i;
function looksProduction(...names) { return names.filter(Boolean).some((n) => PROD.test(String(n))); }

module.exports = { makeRows, words, tagged, looksProduction, PREFIX };
