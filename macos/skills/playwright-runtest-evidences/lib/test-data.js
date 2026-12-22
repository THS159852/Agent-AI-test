'use strict';
/**
 * Test-data tagging: every value the run types into the app carries the marker "VL Test" (so test records are easy to
 * find and clean up), in a form the field accepts.
 *
 *   free text (name, title, address, note…)  "Customer feedback about delivery"  → "Customer feedback about delivery VL Test"
 *   email                                     "john.smith@example.com"            → "john.smith.vltest@example.com"
 *   url                                       "https://example.com/shop"          → "https://example.com/shop/vl-test"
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
function tagTestValue(value, info = {}, suffix = DEFAULT_SUFFIX) {
  const v = String(value);
  if (!suffix || !v || alreadyTagged(v, suffix)) return v;
  const type = String(info.type || '').toLowerCase();
  const slug = String(suffix).toLowerCase().replace(/\s+/g, '-');            // vl-test
  const word = String(suffix).toLowerCase().replace(/\s+/g, '');             // vltest
  let out;
  if (type === 'email' || (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && !info.tag)) {
    const at = v.lastIndexOf('@');
    out = at > 0 ? `${v.slice(0, at)}.${word}${v.slice(at)}` : v;
  } else if (type === 'url') {
    try { const u = new URL(v); u.pathname = `${u.pathname.replace(/\/$/, '')}/${slug}`; out = u.toString(); } catch (_) { out = v; }
  } else if (NO_TAG_TYPES.has(type) || ['numeric', 'decimal', 'tel'].includes(String(info.inputmode || '').toLowerCase())) {
    return v;
  } else {
    out = `${v} ${suffix}`;
    const max = Number(info.maxLength) || 0;
    if (max > 0 && out.length > max) {
      const room = max - suffix.length - 1;
      if (room < 1) return v;
      out = `${v.slice(0, room).trimEnd()} ${suffix}`;
    }
  }
  if (Number(info.maxLength) > 0 && out.length > Number(info.maxLength)) return v;
  return patternOk(info.pattern, out) ? out : v;
}

module.exports = { tagTestValue, DEFAULT_SUFFIX };
