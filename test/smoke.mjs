/**
 * Smoke test do pipeline.
 *
 * Shaders só falham em runtime, então o que interessa aqui é exercitar o
 * caminho completo num navegador real: importar mídia, preencher a grade,
 * disparar coluna, compilar cada efeito do registro e conferir que o canvas de
 * programa sai com pixels — e depois preto quando o master vai a zero.
 *
 *   npm run build && node test/smoke.mjs
 */

import { existsSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { launchOptions } from './browser.mjs';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173';
const FIXTURES = new URL('./fixtures', import.meta.url).pathname;
const SHOTS = process.env.SHOT_DIR ?? '/tmp/arena-vj-shots';

const failures = [];
let checks = 0;

function check(name, ok, detail = '') {
  checks++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
}

if (!existsSync(`${FIXTURES}/bars.webm`)) {
  console.error(`Fixtures ausentes em ${FIXTURES}. Rode: node test/make-fixtures.mjs`);
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch(launchOptions());
const page = await browser.newPage({ viewport: { width: 1366, height: 1024 } });

const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

await page.goto(BASE, { waitUntil: 'networkidle' });

// --- boot ------------------------------------------------------------------
check('app monta', (await page.locator('.app').count()) === 1);
check('sem tela de erro fatal', (await page.locator('.fatal').count()) === 0);
check('canvas de programa presente', (await page.locator('.program-canvas').count()) === 1);

// O gate de autoplay some no primeiro toque.
await page.locator('.unlock-gate').click();
await page.waitForTimeout(200);
check('gate de autoplay dispensado', (await page.locator('.unlock-gate').count()) === 0);

const layers = await page.locator('.layer-ctl').count();
const cols = await page.locator('.col-head:not(.add)').count();
check('grade padrão 4 camadas × 8 colunas', layers === 4 && cols === 8, `${layers}×${cols}`);

// --- importação ------------------------------------------------------------
await page.setInputFiles('input[type=file]', [
  `${FIXTURES}/bars.webm`,
  `${FIXTURES}/checker.webm`,
  `${FIXTURES}/orb.webm`,
]);
await page.waitForFunction(() => document.querySelectorAll('.media-card').length === 3, null, {
  timeout: 20000,
});
check('3 mídias importadas', (await page.locator('.media-card').count()) === 3);

const thumbs = await page.locator('.media-thumb:not(.placeholder)').count();
check('miniaturas geradas', thumbs === 3, `${thumbs}/3`);

// --- preencher a grade -----------------------------------------------------
// Fluxo de toque: arma a mídia, toca no slot vazio.
const slots = [
  [0, 0], // camada topo, coluna 1
  [1, 1],
  [2, 0],
];
for (let i = 0; i < slots.length; i++) {
  const [layerIdx, colIdx] = slots[i];
  await page.locator('.media-card').nth(i).click();
  await page.locator('.grid-wrap.arming').waitFor({ timeout: 2000 });
  await page
    .locator('.layer-ctl')
    .nth(layerIdx)
    .evaluate((node, col) => {
      // Anda pelos irmãos até a célula da coluna pedida.
      let n = node.nextElementSibling;
      for (let k = 0; k < col; k++) n = n?.nextElementSibling ?? null;
      (n).click();
    }, colIdx);
}
await page.waitForTimeout(300);
const filled = await page.locator('.clip-cell:not(.empty)').count();
check('3 slots preenchidos', filled === 3, `${filled}/3`);

// --- disparo ---------------------------------------------------------------
await page.locator('.col-head:not(.add)').first().click();
await page.waitForTimeout(1500);
check('coluna 1 marcada como ativa', await page.locator('.col-head.active').first().isVisible());
const playing = await page.locator('.clip-cell.playing').count();
check('clipes tocando após disparo da coluna', playing === 2, `${playing} tocando`);

/** Estatísticas do canvas de programa, lidas de volta da GPU. */
async function programStats() {
  return page.evaluate(async () => {
    const canvas = document.querySelector('.program-canvas');
    // Espera dois frames para pegar o estado já composto.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bmp = document.createElement('canvas');
    bmp.width = canvas.width;
    bmp.height = canvas.height;
    const ctx = bmp.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    let sum = 0;
    let max = 0;
    let nonBlack = 0;
    for (let i = 0; i < data.length; i += 4) {
      const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += l;
      if (l > max) max = l;
      if (l > 8) nonBlack++;
    }
    const px = data.length / 4;
    return { mean: sum / px, max, nonBlackRatio: nonBlack / px, width: bmp.width, height: bmp.height };
  });
}

const lit = await programStats();
check('saída com resolução de composição', lit.width === 1280 && lit.height === 720, `${lit.width}×${lit.height}`);
check('programa renderizando pixels', lit.nonBlackRatio > 0.2, `${(lit.nonBlackRatio * 100).toFixed(1)}% não-preto`);
await page.screenshot({ path: `${SHOTS}/01-playing.png` });

// --- master fader ----------------------------------------------------------
await page.evaluate(() => {
  const s = document.querySelectorAll('.faders .slider')[0];
  s.value = '0';
  s.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(120);
const dark = await programStats();
check('master em 0 apaga a saída', dark.mean < 1.5, `média ${dark.mean.toFixed(2)}`);

await page.evaluate(() => {
  const s = document.querySelectorAll('.faders .slider')[0];
  s.value = '1';
  s.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(120);

// --- crossfader ------------------------------------------------------------
// Camada 1 é do grupo A por padrão; jogando o crossfader para B ela deve sumir.
const xfadeReadings = [];
for (const v of ['0', '1']) {
  await page.evaluate((val) => {
    const s = document.querySelectorAll('.faders .slider')[1];
    s.value = val;
    s.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  await page.waitForTimeout(150);
  xfadeReadings.push((await programStats()).mean);
}
check(
  'crossfader muda a imagem entre A e B',
  Math.abs(xfadeReadings[0] - xfadeReadings[1]) > 2,
  `A=${xfadeReadings[0].toFixed(1)} B=${xfadeReadings[1].toFixed(1)}`,
);
await page.evaluate(() => {
  const s = document.querySelectorAll('.faders .slider')[1];
  s.value = '0';
  s.dispatchEvent(new Event('input', { bubbles: true }));
});

// --- todos os efeitos compilam --------------------------------------------
await page.locator('.clip-cell.playing').first().click();
await page.waitForTimeout(200);
check('painel de efeitos abre no clipe', (await page.locator('.fx-title').textContent())?.startsWith('Clip'));

const effectIds = await page.evaluate(() =>
  [...document.querySelectorAll('.fx-add select option')]
    .map((o) => o.value)
    .filter(Boolean),
);
check('registro expõe efeitos', effectIds.length >= 12, `${effectIds.length} efeitos`);

for (const id of effectIds) {
  consoleErrors.length = 0;
  await page.selectOption('.fx-add select', id);
  await page.waitForTimeout(260);
  const stats = await programStats();
  const shaderErr = consoleErrors.filter((e) => /shader|GL_|WebGL|compilar|linkar/i.test(e));
  check(
    `efeito ${id} roda sem erro de shader`,
    shaderErr.length === 0 && Number.isFinite(stats.mean),
    shaderErr[0] ?? '',
  );
  // Remove antes do próximo para medir um de cada vez.
  await page.locator('.fx-card .fx-card-actions button:last-child').last().click();
  await page.waitForTimeout(100);
}

// Empilha três efeitos de uma vez para exercitar a cadeia em ping-pong.
for (const id of ['kaleido', 'rgbshift', 'colorize']) {
  await page.selectOption('.fx-add select', id);
  await page.waitForTimeout(150);
}
const chained = await programStats();
check('cadeia de 3 efeitos renderiza', chained.nonBlackRatio > 0.05, `${(chained.nonBlackRatio * 100).toFixed(1)}%`);
await page.screenshot({ path: `${SHOTS}/02-effects.png` });

// --- transporte / BPM ------------------------------------------------------
const bpmBefore = await page.locator('.bpm-value').textContent();
await page.locator('.btn-nudge, .nudge').first().click();
await page.waitForTimeout(80);
const bpmAfter = await page.locator('.bpm-value').textContent();
check('BPM ajusta pelos botões', bpmBefore !== bpmAfter, `${bpmBefore} → ${bpmAfter}`);

// Tap tempo a 150 BPM (400 ms entre taps). Os cliques são disparados dentro da
// página: o `click()` do Playwright acrescenta centenas de ms e mediria errado.
await page.evaluate(async () => {
  const btn = document.querySelector('.btn-tap');
  for (let i = 0; i < 6; i++) {
    btn.click();
    await new Promise((r) => setTimeout(r, 400));
  }
});
const tapped = Number(await page.locator('.bpm-value').textContent());
check('tap tempo converge para ~150 BPM', Math.abs(tapped - 150) < 15, `${tapped} BPM`);

// --- autopilot -------------------------------------------------------------
await page.evaluate(() => {
  const sel = document.querySelectorAll('.autopilot select')[0];
  sel.value = '1';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.locator('.autopilot .btn').first().click();
await page.waitForTimeout(120);
check('autopilot ativa', await page.locator('.autopilot .btn.active').isVisible());

// Com 1 compasso a 150 BPM (1,6 s) e skipEmpty, ele deve alternar entre as
// duas colunas que têm clipes.
const seen = new Set();
for (let i = 0; i < 14; i++) {
  await page.waitForTimeout(400);
  const idx = await page.evaluate(() =>
    [...document.querySelectorAll('.col-head:not(.add)')].findIndex((n) => n.classList.contains('active')),
  );
  if (idx >= 0) seen.add(idx);
}
check('autopilot avança entre colunas', seen.size >= 2, `colunas vistas: ${[...seen].join(',')}`);
await page.locator('.autopilot .btn').first().click();

// --- persistência ----------------------------------------------------------
await page.reload({ waitUntil: 'networkidle' });
await page.locator('.unlock-gate').click();
await page.waitForFunction(() => document.querySelectorAll('.media-card').length === 3, null, {
  timeout: 20000,
});
const afterReload = await page.locator('.clip-cell:not(.empty)').count();
check('composição e mídia sobrevivem ao reload', afterReload === 3, `${afterReload}/3 slots`);
await page.waitForTimeout(1200);
const afterReloadStats = await programStats();
check(
  'volta tocando após reload',
  afterReloadStats.nonBlackRatio > 0.2,
  `${(afterReloadStats.nonBlackRatio * 100).toFixed(1)}% não-preto`,
);
await page.screenshot({ path: `${SHOTS}/03-after-reload.png` });

// --- projeção sem fio ------------------------------------------------------
// PROJETAR explica o fluxo de espelhamento e, aceito, entra em tela cheia.
check('botão PROJETAR presente', (await page.locator('.btn-projetar').count()) === 1);

let projDialog = '';
page.once('dialog', (d) => {
  projDialog = d.message();
  void d.accept();
});
await page.locator('.btn-projetar').click();
await page.waitForTimeout(300);
check(
  'PROJETAR explica espelhamento e cabo',
  /espelhamento/i.test(projDialog) && /USB-C/i.test(projDialog),
  projDialog.slice(0, 60),
);
check('aceitar o guia entra em tela cheia', await page.locator('.transport').isHidden());
await page.locator('.exit-fullscreen').click();
await page.waitForTimeout(200);

// --- tela cheia ------------------------------------------------------------
await page.locator('.preview-controls .btn', { hasText: 'TELA CHEIA' }).click();
await page.waitForTimeout(200);
check('modo tela cheia esconde a UI', await page.locator('.transport').isHidden());
await page.screenshot({ path: `${SHOTS}/04-fullscreen.png` });
await page.locator('.exit-fullscreen').click();
await page.waitForTimeout(150);
check('sai da tela cheia', await page.locator('.transport').isVisible());

// --- erros de console ------------------------------------------------------
const realErrors = consoleErrors.filter(
  // Falhas de rede de favicon e afins não dizem nada sobre o pipeline.
  (e) => !/favicon|Download the React|net::ERR_FAILED.*icon/i.test(e),
);
check('sem erros de console', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

await browser.close();

console.log(`\n${checks - failures.length}/${checks} verificações passaram`);
console.log(`Screenshots em ${SHOTS}`);
if (failures.length) {
  console.error(`\nFalhas:\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
