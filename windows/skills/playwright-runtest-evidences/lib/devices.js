'use strict';
/**
 * Mobile / tablet device matrix (Android + iOS, portrait + landscape) for createRun({ devices, orientations }).
 *
 *   devices: ['mobile', 'tablet']                        → Pixel 7 + iPhone 15, Galaxy Tab S9 + iPad Pro 11
 *   devices: ['android-phone', 'iPhone 15 Pro Max', { name: 'Galaxy S24', os: 'Android 14' }]
 *   orientations: ['portrait', 'landscape']               (default: both)
 *
 * Each device × orientation runs the testcase in its own browser context with the device's screen size, pixel ratio,
 * touch and user agent (Playwright device profiles), its own video and its own evidence sub-folder.
 * It is EMULATION in Chrome / Edge: layout, responsive CSS, touch and the user agent are those of the device, but the
 * engine is Chromium — iOS Safari (WebKit) specific bugs are not reproduced. Real devices / native apps are not covered.
 */
const PRESETS = {
  'android-phone': ['Pixel 7'],
  'ios-phone': ['iPhone 15'],
  'android-tablet': ['Galaxy Tab S9'],
  'ios-tablet': ['iPad Pro 11'],
  mobile: ['Pixel 7', 'iPhone 15'],
  phone: ['Pixel 7', 'iPhone 15'],
  tablet: ['Galaxy Tab S9', 'iPad Pro 11'],
  all: ['Pixel 7', 'iPhone 15', 'Galaxy Tab S9', 'iPad Pro 11'],
  'mobile-tablet': ['Pixel 7', 'iPhone 15', 'Galaxy Tab S9', 'iPad Pro 11'],
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function osFromUA(ua, name) {
  let m = /(?:iPhone|CPU) OS (\d+)_(\d+)/.exec(ua || '');
  if (m) return { platform: 'iOS', os: `iOS ${m[1]}.${m[2]}` };
  m = /Android (\d+(?:\.\d+)?)/.exec(ua || '');
  if (m) return { platform: 'Android', os: `Android ${m[1]}` };
  if (/iPad|iPhone/i.test(name)) return { platform: 'iOS', os: 'iOS' };
  return { platform: 'Android', os: 'Android' };
}

function browserFromUA(ua, platform) {
  if (/EdgA|EdgiOS/.test(ua)) return 'Edge';
  if (/CriOS|Chrome\//.test(ua)) return 'Chrome';
  if (platform === 'iOS') return 'Safari';
  return 'Browser';
}

/** → [{ name, orientation, label, slug, platform, os, browser, contextOptions }] */
function resolveDevices(pw, devices, orientations) {
  if (!devices || (Array.isArray(devices) && !devices.length)) return [];
  const list = (Array.isArray(devices) ? devices : [devices]).flatMap((d) => (typeof d === 'string' && PRESETS[d.toLowerCase()] ? PRESETS[d.toLowerCase()] : [d]));
  const ors = orientations && orientations.length ? orientations : ['portrait', 'landscape'];
  const out = [];
  for (const d of list) {
    const spec = typeof d === 'string' ? { name: d } : d;
    for (const o of (spec.orientations || ors)) {
      const land = /^land/i.test(o);
      const base = pw.devices[spec.name];
      if (!base) throw new Error(`Unknown device "${spec.name}". Use a Playwright device name (e.g. "Pixel 7", "iPhone 15", "Galaxy Tab S9", "iPad Pro 11") or a preset: ${Object.keys(PRESETS).join(', ')}`);
      const prof = (land && pw.devices[`${spec.name} landscape`]) || base;
      let viewport = { ...prof.viewport };
      if (land && !pw.devices[`${spec.name} landscape`] && viewport.height > viewport.width) viewport = { width: viewport.height, height: viewport.width };
      if (!land && viewport.width > viewport.height && !pw.devices[`${spec.name} landscape`]) viewport = { width: viewport.height, height: viewport.width };
      const { platform, os } = osFromUA(prof.userAgent, spec.name);
      const orientation = land ? 'landscape' : 'portrait';
      const contextOptions = { viewport, userAgent: prof.userAgent, deviceScaleFactor: prof.deviceScaleFactor, isMobile: prof.isMobile, hasTouch: prof.hasTouch, ...(spec.contextOptions || {}) };
      out.push({
        name: spec.name, orientation, platform: spec.platform || platform, os: spec.os || os,
        browser: spec.browser || `${browserFromUA(prof.userAgent, platform)} (emulated)`,
        label: `${spec.name} (${spec.os || os}) - ${orientation}`, slug: `${slug(spec.name)}_${orientation}`, contextOptions,
      });
    }
  }
  return out;
}

const RANK = { FAIL: 5, BLOCKED: 4, 'IN PROGRESS': 3, 'NOT RUN': 3, PASS: 2, SKIPPED: 1, QA: 1, RETEST: 1 };
const worst = (list) => list.reduce((a, b) => ((RANK[b] || 0) > (RANK[a] || 0) ? b : a), list[0]);

/** Merge the per-device results of one testcase into the case result r (evidence paths get the device sub-folder). */
function mergeDeviceResults(r, subs) {
  const pre = (d, f) => `${d.slug}/${f}`;
  r.steps.forEach((s, i) => {
    const per = subs.map(({ device: d, r: x }) => ({ d, s: x.steps[i] })).filter((p) => p.s);
    if (!per.length) return;
    s.status = worst(per.map((p) => p.s.status));
    s.timestamp = per.map((p) => p.s.timestamp).filter(Boolean)[0] || null;
    s.reason = per.filter((p) => p.s.status !== 'PASS' && p.s.reason).map((p) => `[${p.d.label}] ${p.s.reason}`).join('\n');
    s.actual = per.map((p) => `[${p.d.label}] ${p.s.actual || p.s.status}`).join('\n');
    s.evidences = per.flatMap((p) => p.s.evidences.map((f) => pre(p.d, f)));
    s.checks = per.flatMap((p) => p.s.checks.map((k) => ({ ...k, description: `[${p.d.label}] ${k.description}` })));
    for (const key of ['inferred', 'entered', 'timeline', 'dataFiles']) {
      const all = per.flatMap((p) => (p.s[key] || []).map((v) => (typeof v === 'string' ? `[${p.d.label}] ${v}` : { ...v, device: p.d.label })));
      if (all.length) s[key] = all;
    }
  });
  r.screenshots = subs.flatMap(({ device: d, r: x }) => x.screenshots.map((sc) => ({ ...sc, file: pre(d, sc.file), label: `[${d.label}] ${sc.label}` })));
  r.notes.push(...subs.flatMap(({ device: d, r: x }) => x.notes.map((n) => `[${d.label}] ${n}`)));
  r.videos = subs.filter(({ r: x }) => x.video).map(({ device: d, r: x }) => ({ device: d.label, file: pre(d, x.video) }));
  r.video = r.videos.length ? r.videos[0].file : null;
  const failedSetup = subs.filter(({ r: x }) => x.setupError);
  if (failedSetup.length && failedSetup.length === subs.length) {
    r.setupError = { status: worst(failedSetup.map(({ r: x }) => x.setupError.status)), reason: failedSetup.map(({ device: d, r: x }) => `[${d.label}] ${x.setupError.reason}`).join('; ') };
  }
  r.devices = subs.map(({ device: d, r: x }) => {
    const fs = x.steps.find((s) => s.status === 'FAIL');
    const shots = fs ? fs.evidences.filter((e) => /\.png$/i.test(e)).slice(-1).map((f) => pre(d, f)) : [];
    return { name: d.name, orientation: d.orientation, platform: d.platform, os: d.os, browser: d.browser, label: d.label, slug: d.slug,
      status: x.status, reason: x.reason, video: x.video ? pre(d, x.video) : null, failShots: shots };
  });
}

module.exports = { PRESETS, resolveDevices, mergeDeviceResults };
