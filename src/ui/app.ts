/** Montagem da interface e ligação com o engine. */

import { VJEngine } from '../engine/VJEngine';
import { button, el } from './dom';
import { createClipGrid } from './clipGrid';
import { createEffectsPanel } from './effectsPanel';
import { createMediaBrowser } from './mediaBrowser';
import { OutputManager, createFullscreenToggle } from './output';
import { createTransport } from './transport';

const RESOLUTIONS: Array<[string, number, number]> = [
  ['720p', 1280, 720],
  ['1080p', 1920, 1080],
  ['540p', 960, 540],
  ['XGA 4:3', 1024, 768],
];

export async function mountApp(root: HTMLElement): Promise<VJEngine> {
  const engine = new VJEngine();

  const canvas = el('canvas', { class: 'program-canvas' });
  const output = new OutputManager(canvas, (open) => {
    app.classList.toggle('output-open', open);
    const btn = app.querySelector('.btn-output');
    btn?.classList.toggle('active', open);
  });

  const app = el('div', { class: 'app' });
  const toggleFullscreen = createFullscreenToggle(app);

  // O iPadOS não roteia MediaStream por AirPlay (testado: o seletor abre e a TV
  // cai no espelhamento), então o botão guia o fluxo que funciona em vez de
  // fingir uma saída dedicada.
  const projBtn = button('PROJETAR', () => {
    const ok = confirm(
      'Sem fio (AirPlay), o iPadOS só espelha a tela inteira — não dá para ' +
        'enviar apenas o programa.\n\n' +
        'Fluxo que funciona:\n' +
        '1. Central de Controle → Espelhamento de Tela → sua Apple TV;\n' +
        '2. OK aqui para entrar em tela cheia — o telão passa a mostrar só o programa.\n\n' +
        'Para operar o console ENQUANTO projeta, use um adaptador USB-C→HDMI ' +
        'com Stage Manager e o botão OUTPUT.\n\n' +
        'Entrar em tela cheia agora?',
    );
    if (ok) toggleFullscreen();
  }, {
    class: 'btn btn-projetar',
    title: 'Guia de projeção sem fio (espelhamento + tela cheia)',
  });

  const transport = createTransport(engine, () => output.toggle());
  const grid = createClipGrid(engine);
  const browser = createMediaBrowser(engine, (mediaId) => grid.setPendingMedia(mediaId));
  const fx = createEffectsPanel(engine);

  // ---- rail de preview ----------------------------------------------------
  const resSelect = el('select', { class: 'select' });
  for (const [label, w, h] of RESOLUTIONS) {
    resSelect.append(
      el('option', {
        value: `${w}x${h}`,
        selected: w === engine.state.outputWidth && h === engine.state.outputHeight,
        text: label,
      }),
    );
  }
  resSelect.addEventListener('change', () => {
    const [w, h] = resSelect.value.split('x').map(Number);
    engine.setOutputResolution(w, h);
  });

  const fpsLabel = el('span', { class: 'fps' });
  const preview = el(
    'aside',
    { class: 'preview-rail' },
    el(
      'div',
      { class: 'preview-head' },
      el('h2', { text: 'PROGRAM' }),
      fpsLabel,
    ),
    el('div', { class: 'preview-frame' }, canvas),
    el(
      'div',
      { class: 'preview-controls' },
      resSelect,
      projBtn,
      button('TELA CHEIA', toggleFullscreen, { class: 'btn' }),
      el('p', {
        class: 'preview-hint',
        text:
          'PROJETAR guia a projeção sem fio (espelhamento + tela cheia). ' +
          'OUTPUT mantém o console, mas exige monitor por cabo com Stage Manager.',
      }),
    ),
  );

  const main = el('div', { class: 'main' }, browser, grid.root, preview);
  app.append(transport, main, fx);

  // Botão de saída da tela cheia, visível só nesse modo.
  app.append(button('✕ SAIR', toggleFullscreen, { class: 'exit-fullscreen' }));

  root.append(app);

  // ---- destravar reprodução ----------------------------------------------
  const gate = el(
    'div',
    { class: 'unlock-gate' },
    el(
      'div',
      { class: 'unlock-card' },
      el('h1', { text: 'ARENA VJ' }),
      el('p', { text: 'O iPadOS só libera vídeo depois de um toque. Toque para começar.' }),
      button('COMEÇAR', () => {}, { class: 'btn btn-big' }),
    ),
  );
  const dismissGate = async () => {
    gate.remove();
    await engine.unlock();
  };
  gate.addEventListener('click', () => void dismissGate());
  root.append(gate);

  await engine.init(canvas);

  // ---- contador de FPS ----------------------------------------------------
  let frames = 0;
  let lastFpsUpdate = performance.now();
  const fpsTick = () => {
    frames++;
    const now = performance.now();
    if (now - lastFpsUpdate >= 1000) {
      fpsLabel.textContent = `${Math.round((frames * 1000) / (now - lastFpsUpdate))} fps`;
      frames = 0;
      lastFpsUpdate = now;
    }
    requestAnimationFrame(fpsTick);
  };
  requestAnimationFrame(fpsTick);

  installKeyboardShortcuts(engine, output, toggleFullscreen);

  // Ao voltar do segundo plano o Safari pausa os vídeos; retoma sem intervenção.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void engine.unlock();
  });

  return engine;
}

/**
 * Atalhos de teclado — úteis com um teclado acoplado ao iPad, onde a maior
 * parte da operação ao vivo é disparo de coluna.
 */
function installKeyboardShortcuts(
  engine: VJEngine,
  output: OutputManager,
  toggleFullscreen: () => void,
): void {
  window.addEventListener('keydown', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;

    // 1..9 disparam colunas.
    if (/^[1-9]$/.test(ev.key)) {
      const idx = Number(ev.key) - 1;
      if (idx < engine.state.columns.length) {
        engine.triggerColumn(idx);
        ev.preventDefault();
      }
      return;
    }

    switch (ev.key.toLowerCase()) {
      case ' ':
        engine.toggleTransport();
        ev.preventDefault();
        break;
      case 't':
        engine.tapTempo();
        break;
      case 'r':
        engine.resync();
        break;
      case 'a':
        engine.setAutopilot({ enabled: !engine.state.autopilot.enabled });
        break;
      case 'o':
        output.toggle();
        break;
      case 'f':
        toggleFullscreen();
        break;
      case 'escape':
        engine.clearAll();
        break;
    }
  });
}
