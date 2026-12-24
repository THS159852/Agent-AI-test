'use strict';
/**
 * Test-data tagging: every value the run types into the app STARTS with the marker "VL Test" (user rule, same as the
 * bulk data and the CMS data), so test records are easy to find and trace, in a form the field accepts.
 *
 *   free text (name, title, address, note…)  "Customer feedback about delivery"  → "VL Test Customer feedback about delivery"
 *   email                                     "john.smith@example.com"            → "vltest.john.smith@example.com"
 *   url                                       "https://example.com/shop"          → "https://example.com/vl-test/shop"
 * position 'suffix' (createRun({ testDataPosition: 'suffix' })) puts the marker at the end instead (old behaviour).
 *   number / tel / date / time / range / color, numeric inputmode, a pattern the tagged value breaks,
 *   password, hidden                          → unchanged (the field cannot hold the marker)
 * maxlength: the base text is shortened so the marker still fits; a field too short for it keeps the plain value.
 */
const DEFAULT_SUFFIX = 'VL Test';
const NO_TAG_TYPES = new Set(['number', 'tel', 'date', 'time', 'datetime-local', 'month', 'week', 'range', 'color',
  'password', 'hidden', 'checkbox', 'radio', 'file', 'submit', 'button']);

function alreadyTagged(v, suffix) {
  const squash = (s) => String(s).toLowerCase().replace(/[\s._-]+/g, '');
  return squash(v).includes(squash(suffix));
}

function patternOk(pattern, v) {
  if (!pattern) return true;
  try { return new RegExp(`^(?:${pattern})$`, 'u').test(v); } catch (_) { return false; }
}

/** info: { tag, type, maxLength, pattern, inputmode } of the target element. */
function tagTestValue(value, info = {}, suffix = DEFAULT_SUFFIX, position = 'prefix') {
  const pre = position !== 'suffix';
  const v = String(value);
  if (!suffix || !v || alreadyTagged(v, suffix)) return v;
  const type = String(info.type || '').toLowerCase();
  const slug = String(suffix).toLowerCase().replace(/\s+/g, '-');            // vl-test
  const word = String(suffix).toLowerCase().replace(/\s+/g, '');             // vltest
  let out;
  if (type === 'email' || (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && !info.tag)) {
    const at = v.lastIndexOf('@');
    out = at > 0 ? (pre ? `${word}.${v}` : `${v.slice(0, at)}.${word}${v.slice(at)}`) : v;
  } else if (type === 'url') {
    try { const u = new URL(v); u.pathname = pre ? `/${slug}${u.pathname === '/' ? '' : u.pathname}` : `${u.pathname.replace(/\/$/, '')}/${slug}`; out = u.toString(); } catch (_) { out = v; }
  } else if (NO_TAG_TYPES.has(type) || ['numeric', 'decimal', 'tel'].includes(String(info.inputmode || '').toLowerCase())) {
    return v;
  } else {
    out = pre ? `${suffix} ${v}` : `${v} ${suffix}`;
    const max = Number(info.maxLength) || 0;
    if (max > 0 && out.length > max) {
      const room = max - suffix.length - 1;
      if (room < 1) return v;
      out = pre ? `${suffix} ${v.slice(0, room).trimEnd()}` : `${v.slice(0, room).trimEnd()} ${suffix}`;
    }
  }
  if (Number(info.maxLength) > 0 && out.length > Number(info.maxLength)) return v;
  return patternOk(info.pattern, out) ? out : v;
}

// ---- Length test data -------------------------------------------------------------------------------------------
// Length / boundary checks (max-1, max, max+1, very long text) use grammatically correct English sentences, never one
// character repeated ("aaaa…"), so the screenshot shows real-looking text and wrapping. Japanese or other languages:
// pass your own sentences (opts.sentences) when the prompt asks for them.
const LENGTH_SENTENCES = [
  'This is VL Test data for the length check.',
  'The customer asked us to deliver the order before the weekend.',
  'Our team reviewed the request and confirmed the delivery schedule.',
  'Please contact the support desk if you have any further questions.',
  'The new product will be available in all stores next month.',
  'We would like to thank you for your patience and understanding.',
  'The meeting has been moved to Thursday afternoon at three o\'clock.',
  'All participants should bring a copy of the signed agreement.',
  'The report includes a short summary of the results for this quarter.',
  'Several users mentioned that the search page loads quickly now.',
];
// Short complete sentences (3 to 22 characters) used to land on the exact length.
const SHORT_SENTENCES = ['Hi.', 'Yes.', 'Okay.', 'Do it.', 'Thanks.', 'See you.', 'All done.', 'Thank you.', 'Looks good.',
  'Please wait.', 'See you soon.', 'That is right.', 'It looks great.', 'Have a nice day.', 'We will call you.',
  'The form is ready.', 'Everything is fine.', 'Please call us back.', 'The data was updated.', 'We received your note.'];

/** Distinct sentences from pool joined by single spaces, exactly len characters, fewest sentences (0/1 knapsack). */
function exactSentences(len, pool) {
  const from = new Array(len + 2).fill(null); from[0] = { n: 0 };
  pool.forEach((sen, idx) => {
    const w = sen.length + 1;                          // sentence + the space before it
    for (let k = len + 1; k >= w; k--) {
      if (from[k - w] && (!from[k] || from[k - w].n + 1 < from[k].n)) from[k] = { n: from[k - w].n + 1, prev: k - w, idx };
    }
  });
  if (!from[len + 1]) return null;                     // len + 1: the first sentence has no space before it
  const used = []; for (let k = len + 1; k > 0; k = from[k].prev) used.push(from[k].idx);
  return used.sort((x, y) => x - y).map((j) => pool[j]).join(' ');   // pool order: marker sentence, long, then short
}

/**
 * English text of exactly n characters, made only of complete, grammatically correct sentences (the first one carries
 * the "VL Test" marker).   lengthText(100)  lengthText(256)  lengthText(5001)
 * opts: { sentences } your own sentence list (e.g. Japanese when the prompt asks); cut at n characters.
 */
function lengthText(n, opts = {}) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  if (Array.isArray(opts.sentences) && opts.sentences.length) {
    const one = opts.sentences.join(' ');
    return one.concat(' ', one).repeat(Math.ceil(n / Math.max(1, one.length)) + 1).slice(0, n);
  }
  if (n === 0) return '';
  if (n === 1) return 'I';
  if (n === 2) return 'OK';
  // long sentences in turn while more than ~250 characters are left, then an exact mix of distinct sentences
  let out = ''; let i = 0;
  if (n >= LENGTH_SENTENCES[0].length + 4) { out = LENGTH_SENTENCES[0]; i = 1; }   // marker sentence first when it fits
  while (n - out.length > 250) { out += (out ? ' ' : '') + LENGTH_SENTENCES[i % LENGTH_SENTENCES.length]; i++; }
  const rest = n - out.length - (out ? 1 : 0);
  const start = i % LENGTH_SENTENCES.length;
  const pool = [...LENGTH_SENTENCES.slice(start), ...LENGTH_SENTENCES.slice(0, start), ...SHORT_SENTENCES]
    .filter((x) => !(i <= LENGTH_SENTENCES.length && x === LENGTH_SENTENCES[0]));
  const tail = exactSentences(rest, pool);
  return out ? `${out} ${tail}` : tail;
}

module.exports = { tagTestValue, DEFAULT_SUFFIX, lengthText, LENGTH_SENTENCES };
