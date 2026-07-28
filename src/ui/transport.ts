/** Barra superior: relógio, tap tempo, autopilot, master e crossfader. */

import type { VJEngine } from '../engine/VJEngine';
import { button, clear, el, slider } from './dom';

export function createTransport(engine: VJEngine, onToggleOutput: () => void): HTMLElement {
  const root = el('header', { class: 'transport' });

  // ---- relógio ------------------------------------------------------------
  const bpmValue = el('span', { class: 'bpm-value', text: engine.clock.bpm.toFixed(1) });
  const beatDots = el('div', { class: 'beat-dots' });
  const dots: HTMLElement[] = [];
  for (let i = 0; i < engine.clock.beatsPerBar; i++) {
    const d = el('span', { class: 'beat-dot' });
    dots.push(d);
    beatDots.append(d);
  }

  const bpmDown = button('−', () => engine.setBpm(engine.clock.bpm - 1), { class: 'btn nudge' });
  const bpmUp = button('+', () => engine.setBpm(engine.clock.bpm + 1), { class: 'btn nudge' });
  const tap = button('TAP', () => engine.tapTempo(), { class: 'btn btn-tap' });
  const playBtn = button('⏸', () => engine.toggleTransport(), { class: 'btn btn-play' });
  const resync = button('RESYNC', () => engine.resync(), { class: 'btn' });

  const clockBox = el(
    'div',
    { class: 'panel clock' },
    el('div', { class: 'clock-readout' }, bpmValue, el('span', { class: 'bpm-unit', text: 'BPM' })),
    beatDots,
    el('div', { class: 'clock-buttons' }, bpmDown, tap, bpmUp, playBtn, resync),
  );

  // ---- autopilot ----------------------------------------------------------
  const ap = engine.state.autopilot;
  const apToggle = button('AUTOPILOT', () => {
    engine.setAutopilot({ enabled: !engine.state.autopilot.enabled });
  }, { class: 'btn btn-wide' });

  const barsSelect = el('select', { class: 'select' });
  for (const n of [1, 2, 4, 8, 16, 32]) {
    barsSelect.append(el('option', { value: String(n), selected: n === ap.everyBars, text: `${n} bar${n > 1 ? 's' : ''}` }));
  }
  barsSelect.addEventListener('change', () =>
    engine.setAutopilot({ everyBars: Number(barsSelect.value) }),
  );

  const modeSelect = el('select', { class: 'select' });
  for (const [v, label] of [['forward', '→'], ['backward', '←'], ['random', 'random']] as const) {
    modeSelect.append(el('option', { value: v, selected: v === ap.mode, text: label }));
  }
  modeSelect.addEventListener('change', () =>
    engine.setAutopilot({ mode: modeSelect.value as 'forward' | 'backward' | 'random' }),
  );

  const apBox = el(
    'div',
    { class: 'panel autopilot' },
    apToggle,
    el('div', { class: 'row' }, barsSelect, modeSelect),
  );

  // ---- faders -------------------------------------------------------------
  const masterSlider = slider({
    min: 0,
    max: 1,
    value: engine.state.master,
    onInput: (v) => {
      engine.setMaster(v);
      masterValue.textContent = `${Math.round(v * 100)}%`;
    },
  });
  const masterValue = el('span', { class: 'fader-value', text: `${Math.round(engine.state.master * 100)}%` });

  const xfSlider = slider({
    min: 0,
    max: 1,
    value: engine.state.crossfade,
    onInput: (v) => {
      engine.setCrossfade(v);
      updateXfLabel(v);
    },
  });
  xfSlider.classList.add('crossfader');
  const xfLabel = el('span', { class: 'fader-value' });
  const updateXfLabel = (v: number) => {
    xfLabel.textContent = v < 0.02 ? 'A' : v > 0.98 ? 'B' : `${Math.round((1 - v) * 100)}/${Math.round(v * 100)}`;
  };
  updateXfLabel(engine.state.crossfade);

  const fadersBox = el(
    'div',
    { class: 'panel faders' },
    el('div', { class: 'fader' }, el('span', { class: 'fader-label', text: 'MASTER' }), masterSlider, masterValue),
    el(
      'div',
      { class: 'fader' },
      el('span', { class: 'fader-label', text: 'A ◄ XFADE ► B' }),
      xfSlider,
      xfLabel,
    ),
  );

  // ---- saída --------------------------------------------------------------
  const outputBtn = button('OUTPUT', onToggleOutput, { class: 'btn btn-output' });
  const panicBtn = button('CLEAR ALL', () => engine.clearAll(), { class: 'btn btn-danger' });

  root.append(
    el('div', { class: 'brand' }, el('span', { class: 'brand-mark', text: '▶' }), el('span', { text: 'ARENA VJ' })),
    clockBox,
    apBox,
    fadersBox,
    el('div', { class: 'panel out-panel' }, outputBtn, panicBtn),
  );

  // ---- atualizações -------------------------------------------------------
  const syncTransport = () => {
    bpmValue.textContent = engine.clock.bpm.toFixed(1);
    playBtn.textContent = engine.clock.running ? '⏸' : '▶';
    playBtn.classList.toggle('active', engine.clock.running);
    apToggle.classList.toggle('active', engine.state.autopilot.enabled);
    if (Math.abs(Number(masterSlider.value) - engine.state.master) > 0.001) {
      masterSlider.value = String(engine.state.master);
      masterValue.textContent = `${Math.round(engine.state.master * 100)}%`;
    }
    if (Math.abs(Number(xfSlider.value) - engine.state.crossfade) > 0.001) {
      xfSlider.value = String(engine.state.crossfade);
      updateXfLabel(engine.state.crossfade);
    }
    if (dots.length !== engine.clock.beatsPerBar) {
      clear(beatDots);
      dots.length = 0;
      for (let i = 0; i < engine.clock.beatsPerBar; i++) {
        const d = el('span', { class: 'beat-dot' });
        dots.push(d);
        beatDots.append(d);
      }
    }
  };
  engine.store.on('transport', syncTransport);
  syncTransport();

  // O pisca do metrônomo acompanha o relógio, não o store: é por frame.
  const tick = () => {
    const active = engine.clock.beatInBar - 1;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('on', i === active && engine.clock.running);
      dots[i].classList.toggle('downbeat', i === 0);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  return root;
}
