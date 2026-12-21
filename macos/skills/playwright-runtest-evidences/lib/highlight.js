'use strict';
/**
 * Non-invasive visual overlays for evidence (screenshots + video).
 * Overlays are absolutely positioned <div>s with pointer-events:none, appended to <html>.
 * They never touch the application's DOM nodes, styles or business logic.
 */

const COLORS = {
  click: '#ff6d00',   // orange: element being clicked
  target: '#00c853',  // green: element/image under verification
  input: '#2979ff',   // blue: field being filled
  fail: '#d50000',    // red: element where a check failed
};

let seq = 0;

async function boxOf(locator, timeout = 3000) {
  try { await locator.first().scrollIntoViewIfNeeded({ timeout }); } catch (_) { /* ignore */ }
  try { return await locator.first().boundingBox({ timeout }); } catch (_) { return null; }
}

/**
 * Draw an outline around a locator. Returns an id to remove it later (or null if not visible).
 * shape: 'rect' | 'circle'
 */
async function drawHighlight(locator, { color = COLORS.target, shape = 'rect', label = '', timeout } = {}) {
  const box = await boxOf(locator, timeout);
  if (!box) return null;
  const page = locator.page();
  const id = `__pw_ev_hl_${++seq}`;
  await page.evaluate(({ box, color, shape, label, id }) => {
    const pad = shape === 'circle' ? Math.max(10, Math.min(box.width, box.height) * 0.18) : 4;
    const d = document.createElement('div');
    d.id = id;
    d.setAttribute('data-pw-evidence-overlay', '1');
    Object.assign(d.style, {
      position: 'fixed', left: `${box.x - pad}px`, top: `${box.y - pad}px`,
      width: `${box.width + pad * 2}px`, height: `${box.height + pad * 2}px`,
      border: `3px solid ${color}`, borderRadius: shape === 'circle' ? '50%' : '6px',
      boxShadow: `0 0 0 2px rgba(255,255,255,.85), 0 0 12px ${color}`,
      boxSizing: 'border-box', pointerEvents: 'none', zIndex: '2147483646', background: 'transparent',
    });
    if (label) {
      const t = document.createElement('span');
      t.textContent = label;
      Object.assign(t.style, {
        position: 'absolute', left: '-3px', top: box.y - pad > 22 ? '-22px' : 'calc(100% + 2px)',
        background: color, color: '#fff', font: '600 11px/16px system-ui, sans-serif',
        padding: '1px 6px', borderRadius: '4px', whiteSpace: 'nowrap',
      });
      d.appendChild(t);
    }
    document.documentElement.appendChild(d);
  }, { box, color, shape, label, id }).catch(() => null);
  return { page, id };
}

async function removeHighlight(h) {
  if (!h) return;
  await h.page.evaluate((id) => { const e = document.getElementById(id); if (e) e.remove(); }, h.id).catch(() => {});
}

async function clearHighlights(page) {
  await page.evaluate(() => document.querySelectorAll('[data-pw-evidence-overlay]').forEach((e) => e.remove())).catch(() => {});
}

/** Init script: a small caption badge (case + step) so video frames are traceable. */
function captionInitScript() {
  return (base) => {
    const render = () => {
      if (!document.documentElement) return;
      let b = document.getElementById('__pw_ev_caption');
      let stored = '';
      try { stored = sessionStorage.getItem('__pw_ev_caption') || ''; } catch (_) { /* opaque origin */ }
      const text = window.__PW_EV_CAPTION__ || stored || base || '';
      if (!text) { if (b) b.remove(); return; }
      if (!b) {
        b = document.createElement('div');
        b.id = '__pw_ev_caption';
        b.setAttribute('data-pw-evidence-overlay', '1');
        Object.assign(b.style, {
          position: 'fixed', right: '6px', bottom: '6px', zIndex: '2147483647', pointerEvents: 'none',
          background: 'rgba(0,0,0,.62)', color: '#fff', font: '600 11px/15px system-ui, sans-serif',
          padding: '2px 8px', borderRadius: '4px', maxWidth: '45vw', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        });
        document.documentElement.appendChild(b);
      }
      b.textContent = text;
    };
    window.__PW_EV_RENDER_CAPTION__ = render;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
    else render();
  };
}

async function setCaption(page, text) {
  await page.evaluate((t) => {
    window.__PW_EV_CAPTION__ = t;
    try { sessionStorage.setItem('__pw_ev_caption', t); } catch (_) { /* opaque origin */ }
    if (window.__PW_EV_RENDER_CAPTION__) window.__PW_EV_RENDER_CAPTION__();
  }, text).catch(() => {});
}

module.exports = { COLORS, drawHighlight, removeHighlight, clearHighlights, captionInitScript, setCaption };
