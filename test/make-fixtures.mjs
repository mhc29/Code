/**
 * Gera clipes de teste (WebM/VP8) usando o próprio Chromium: uma animação em
 * canvas gravada com MediaRecorder. Evita depender de um ffmpeg completo na
 * máquina e produz arquivos que o navegador garantidamente decodifica.
 *
 *   node test/make-fixtures.mjs [dir]
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { launchOptions } from './browser.mjs';

const OUT_DIR = process.argv[2] ?? new URL('./fixtures', import.meta.url).pathname;
const DURATION_MS = 3000;

const PATTERNS = {
  // Barras coloridas rolando — dá para conferir cor e movimento num screenshot.
  bars: `
    const cols = ['#f00','#ff0','#0f0','#0ff','#00f','#f0f','#fff'];
    for (let i = 0; i < cols.length; i++) {
      const w = c.width / cols.length;
      ctx.fillStyle = cols[(i + Math.floor(t * 8)) % cols.length];
      ctx.fillRect(i * w, 0, w + 1, c.height);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, c.height * 0.7, c.width, c.height * 0.3);
  `,
  // Xadrez pulsante em ciano/magenta.
  checker: `
    const s = 40;
    for (let y = 0; y < c.height; y += s) for (let x = 0; x < c.width; x += s) {
      const on = ((x / s + y / s + Math.floor(t * 6)) % 2) === 0;
      ctx.fillStyle = on ? '#00dcff' : '#ff00c8';
      ctx.fillRect(x, y, s, s);
    }
  `,
  // Orbe varrendo a tela — bom para ver blend e transform.
  orb: `
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, c.width, c.height);
    const cx = c.width * (0.5 + 0.34 * Math.cos(t * Math.PI * 2));
    const cy = c.height * (0.5 + 0.34 * Math.sin(t * Math.PI * 2));
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, c.height * 0.4);
    g.addColorStop(0, '#ffb020');
    g.addColorStop(1, 'rgba(255,80,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
  `,
};

/** Grava uma animação de canvas e devolve o WebM em base64. */
async function record(page, drawBody) {
  return page.evaluate(
    async ([body, ms]) => {
      const c = document.createElement('canvas');
      c.width = 480;
      c.height = 270;
      const ctx = c.getContext('2d');
      const draw = new Function('c', 'ctx', 't', body);

      const stream = c.captureStream(25);
      const chunks = [];
      const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

      const start = performance.now();
      let raf = 0;
      const loop = () => {
        const t = ((performance.now() - start) % ms) / ms;
        draw(c, ctx, t);
        raf = requestAnimationFrame(loop);
      };
      loop();

      rec.start();
      await new Promise((r) => setTimeout(r, ms));
      cancelAnimationFrame(raf);
      await new Promise((r) => {
        rec.onstop = r;
        rec.stop();
      });

      const blob = new Blob(chunks, { type: 'video/webm' });
      const buf = await blob.arrayBuffer();
      let bin = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    },
    [drawBody, DURATION_MS],
  );
}

const browser = await chromium.launch(launchOptions());
const page = await browser.newPage();
await page.goto('about:blank');

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, body] of Object.entries(PATTERNS)) {
  const b64 = await record(page, body);
  const path = `${OUT_DIR}/${name}.webm`;
  writeFileSync(path, Buffer.from(b64, 'base64'));
  console.log(`${path} — ${(Buffer.from(b64, 'base64').length / 1024).toFixed(1)} KB`);
}

await browser.close();
