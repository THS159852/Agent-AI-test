'use strict';
/**
 * Video recording WITHOUT ffmpeg (machines where Playwright's ffmpeg cannot be downloaded).
 *
 *   tested page ── CDP Page.startScreencast (JPEG frames + arrival time)
 *        └─▶ hidden headless "encoder" page (same Chrome/Edge):
 *              WebCodecs VideoEncoder (VP8)  →  webm-muxer  →  execution_<TC>.webm
 *
 * Frames carry their own timestamps, so the result does not depend on rendering speed;
 * a static screen simply keeps the last frame until the next change.
 * Chromium-based browsers only (Chromium, Chrome, Edge).
 */
const fs = require('fs');
const path = require('path');

const MUXER_FILE = path.join(__dirname, 'vendor', 'webm-muxer.js');
const ENCODER_URL = 'https://pw-evidence-encoder.localhost/';

class EncoderHost {
  constructor(browserType, launchOptions) {
    this.browserType = browserType;
    this.launchOptions = launchOptions;
    this.browser = null;
  }

  async get() {
    if (!this.browser) {
      const { headless, slowMo, ...rest } = this.launchOptions || {};
      void headless; void slowMo;
      this.browser = await this.browserType.launch({ ...rest, headless: true });
    }
    return this.browser;
  }

  async close() { if (this.browser) await this.browser.close().catch(() => {}); this.browser = null; }
}

class ScreencastRecorder {
  constructor(host) { this.host = host; this.queued = 0; this.chain = Promise.resolve(); this.frames = 0; }

  async start(page, size) {
    if (!fs.existsSync(MUXER_FILE)) throw new Error('lib/vendor/webm-muxer.js missing (run scripts/build-vendor.js)');
    this.page = page;
    const w = size.width - (size.width % 2); const h = size.height - (size.height % 2); // VP8 needs even sizes
    const browser = await this.host.get();
    this.encCtx = await browser.newContext({ viewport: { width: 200, height: 200 } });
    this.enc = await this.encCtx.newPage();
    // secure origin (WebCodecs needs a secure context); served locally, no network
    await this.enc.route(ENCODER_URL, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>encoder</title>' }));
    await this.enc.goto(ENCODER_URL);
    await this.enc.addScriptTag({ content: fs.readFileSync(MUXER_FILE, 'utf8') });
    await this.enc.evaluate(({ w, h }) => {
      /* global WebMMuxer, VideoEncoder, VideoFrame, OffscreenCanvas */
      const muxer = new WebMMuxer.Muxer({ target: new WebMMuxer.ArrayBufferTarget(), video: { codec: 'V_VP8', width: w, height: h, frameRate: 15 } });
      const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { window.__err = String(e); } });
      encoder.configure({ codec: 'vp8', width: w, height: h, bitrate: 2000000, framerate: 15 });
      const canvas = new OffscreenCanvas(w, h); const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      let last = -1; let lastKey = -1e12; let n = 0;
      const emit = (ts) => {
        if (ts <= last) ts = last + 1000;
        // raw RGBA pixels: a canvas-backed VideoFrame can be encoded as a blank frame in headless Chrome
        const px = ctx.getImageData(0, 0, w, h).data;
        const f = new VideoFrame(px, { format: 'RGBA', codedWidth: w, codedHeight: h, timestamp: ts });
        const key = ts - lastKey >= 2e6; if (key) lastKey = ts;   // keyframe every 2s → seekable
        encoder.encode(f, { keyFrame: key }); f.close();
        last = ts; n++;
      };
      emit(0);
      window.__frame = async (b64, tsUs) => {
        const blob = await (await fetch('data:image/jpeg;base64,' + b64)).blob();
        const bmp = await createImageBitmap(blob);
        ctx.drawImage(bmp, 0, 0, w, h); bmp.close();
        emit(tsUs);
      };
      window.__finish = async (endUs) => {
        emit(Math.max(endUs, last + 1000));   // hold the last screen until the end of the testcase
        await encoder.flush(); encoder.close(); muxer.finalize();
        const buf = new Uint8Array(muxer.target.buffer);
        let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return { b64: btoa(s), frames: n, err: window.__err || '' };
      };
    }, { w, h });

    this.t0 = Date.now();
    this.cdp = await page.context().newCDPSession(page);
    this.cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      if (this.queued > 4) return; // encoder lagging → drop this frame (timestamps keep timing correct)
      const ts = (Date.now() - this.t0) * 1000;
      this.queued++; this.frames++;
      this.chain = this.chain.then(() => this.enc.evaluate(([b, t]) => window.__frame(b, t), [data, ts])).catch(() => {}).finally(() => { this.queued--; });
    });
    this.params = { format: 'jpeg', quality: 80, maxWidth: w, maxHeight: h, everyNthFrame: 1 };
    await this.cdp.send('Page.startScreencast', this.params);
    // a cross-site navigation may stop the screencast → restart it
    this.onNav = (frame) => { if (frame === page.mainFrame()) this.cdp.send('Page.startScreencast', this.params).catch(() => {}); };
    page.on('framenavigated', this.onNav);
  }

  /** Stop and write the WebM file. Returns true when a file was written. */
  async stop(outFile) {
    try {
      const endUs = (Date.now() - this.t0) * 1000;
      if (this.page) this.page.off('framenavigated', this.onNav);
      if (this.cdp) { await this.cdp.send('Page.stopScreencast').catch(() => {}); await this.cdp.detach().catch(() => {}); }
      await this.chain.catch(() => {});
      const res = await this.enc.evaluate((t) => window.__finish(t), endUs);
      if (res.err) throw new Error(`video encoder: ${res.err}`);
      if (!res.b64) return false;
      fs.writeFileSync(outFile, Buffer.from(res.b64, 'base64'));
      return true;
    } finally {
      if (this.encCtx) await this.encCtx.close().catch(() => {});
    }
  }
}

module.exports = { EncoderHost, ScreencastRecorder };
