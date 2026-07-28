/**
 * Painel inferior: parâmetros do clipe selecionado e a cadeia de efeitos do
 * clipe ou da camada.
 */

import { EFFECTS } from '../engine/effects/registry';
import type { VJEngine } from '../engine/VJEngine';
import type { EffectInstance, FitMode, PlayMode, SyncMode } from '../engine/types';
import { button, clear, el, field, fmt, select, slider } from './dom';

const FIT_MODES: readonly FitMode[] = ['cover', 'contain', 'stretch', 'native'];
const PLAY_MODES: readonly PlayMode[] = ['loop', 'once', 'pingpong'];
const SYNC_MODES: readonly SyncMode[] = ['free', 'bar', 'beat', 'stretch'];

const SYNC_LABELS: Record<SyncMode, string> = {
  free: 'Livre',
  bar: 'Reinicia por compasso',
  beat: 'Reinicia por batida',
  stretch: 'Estica p/ compassos',
};

export function createEffectsPanel(engine: VJEngine): HTMLElement {
  const root = el('section', { class: 'fx-panel' });
  const header = el('div', { class: 'fx-header' });
  const title = el('h2', { class: 'fx-title', text: 'Nada selecionado' });
  const bodyClip = el('div', { class: 'fx-clip-params' });
  const bodyChain = el('div', { class: 'fx-chain' });
  const addRow = el('div', { class: 'fx-add' });

  const collapse = button('▾', () => {
    root.classList.toggle('collapsed');
    collapse.textContent = root.classList.contains('collapsed') ? '▴' : '▾';
  }, { class: 'btn mini' });

  header.append(title, collapse);
  root.append(header, el('div', { class: 'fx-body' }, bodyClip, el('div', { class: 'fx-chain-wrap' }, addRow, bodyChain)));

  const render = () => {
    const host = engine.selectedEffectHost();
    const sel = engine.state.selection;
    clear(bodyClip);
    clear(bodyChain);
    clear(addRow);

    if (!host) {
      title.textContent = 'Nada selecionado';
      bodyClip.append(
        el('p', { class: 'fx-empty', text: 'Toque num clipe ou no nome de uma camada para editar efeitos.' }),
      );
      return;
    }

    title.textContent = sel.kind === 'clip' ? `Clip · ${host.label}` : `Layer · ${host.label}`;

    if (sel.kind === 'clip') renderClipParams(engine, bodyClip);

    // --- seletor de efeito a adicionar ---
    const picker = el('select', { class: 'select' });
    picker.append(el('option', { value: '', text: '+ Adicionar efeito…' }));
    const byCategory = new Map<string, typeof EFFECTS>();
    for (const def of EFFECTS) {
      const arr = byCategory.get(def.category) ?? [];
      arr.push(def);
      byCategory.set(def.category, arr);
    }
    for (const [cat, defs] of byCategory) {
      const group = el('optgroup', { label: cat });
      for (const d of defs) group.append(el('option', { value: d.id, text: d.label }));
      picker.append(group);
    }
    picker.addEventListener('change', () => {
      if (!picker.value) return;
      engine.addEffect(picker.value);
      picker.value = '';
    });
    addRow.append(picker);

    if (host.effects.length === 0) {
      bodyChain.append(el('p', { class: 'fx-empty', text: 'Cadeia vazia.' }));
      return;
    }
    for (const fx of host.effects) bodyChain.append(effectCard(engine, fx));
  };

  engine.store.on('selection', render);
  render();
  return root;
}

function renderClipParams(engine: VJEngine, target: HTMLElement): void {
  const clip = engine.selectedClip();
  if (!clip) return;

  const box = el('div', { class: 'clip-params' });

  const opacity = slider({
    min: 0,
    max: 1,
    value: clip.opacity,
    onInput: (v) => {
      clip.opacity = v;
      opacityLabel.textContent = fmt(v, true);
      engine.persist();
    },
  });
  const opacityLabel = el('span', { class: 'field-value', text: fmt(clip.opacity, true) });

  const speed = slider({
    min: 0.125,
    max: 4,
    value: clip.speed,
    step: 0.005,
    onInput: (v) => {
      clip.speed = v;
      speedLabel.textContent = `${v.toFixed(2)}×`;
      engine.setClipProp(clip.id, 'speed', v);
    },
  });
  const speedLabel = el('span', { class: 'field-value', text: `${clip.speed.toFixed(2)}×` });

  const scale = slider({
    min: 0.1,
    max: 4,
    value: clip.scale,
    step: 0.005,
    onInput: (v) => {
      clip.scale = v;
      scaleLabel.textContent = `${v.toFixed(2)}×`;
      engine.persist();
    },
  });
  const scaleLabel = el('span', { class: 'field-value', text: `${clip.scale.toFixed(2)}×` });

  const rotation = slider({
    min: -Math.PI,
    max: Math.PI,
    value: clip.rotation,
    step: 0.005,
    onInput: (v) => {
      clip.rotation = v;
      rotationLabel.textContent = `${Math.round((v * 180) / Math.PI)}°`;
      engine.persist();
    },
  });
  const rotationLabel = el('span', { class: 'field-value', text: `${Math.round((clip.rotation * 180) / Math.PI)}°` });

  const syncSel = select(SYNC_MODES, clip.syncMode, (v) => {
    engine.setClipProp(clip.id, 'syncMode', v);
    barsField.style.display = v === 'stretch' ? '' : 'none';
  }, SYNC_LABELS);

  const barsSel = el('select', { class: 'select' });
  for (const n of [1, 2, 4, 8, 16]) {
    barsSel.append(el('option', { value: String(n), selected: n === clip.syncBars, text: `${n}` }));
  }
  barsSel.addEventListener('change', () => engine.setClipProp(clip.id, 'syncBars', Number(barsSel.value)));
  const barsField = field('Compassos', barsSel);
  barsField.style.display = clip.syncMode === 'stretch' ? '' : 'none';

  /** Linha rótulo + controle + leitura, o formato de todas as linhas do painel. */
  const row = (label: string, control: Node, value?: Node) =>
    el(
      'label',
      { class: 'field' },
      el('span', { class: 'field-label', text: label }),
      control,
      value ?? null,
    );

  box.append(
    row('Opacidade', opacity, opacityLabel),
    row('Velocidade', speed, speedLabel),
    row('Escala', scale, scaleLabel),
    row('Rotação', rotation, rotationLabel),
    row('Enquadramento', select(FIT_MODES, clip.fit, (v) => engine.setClipProp(clip.id, 'fit', v))),
    row('Reprodução', select(PLAY_MODES, clip.playMode, (v) => engine.setClipProp(clip.id, 'playMode', v))),
    row('Sync', syncSel),
    barsField,
  );
  target.append(box);
}

function effectCard(engine: VJEngine, fx: EffectInstance): HTMLElement {
  const card = el('div', { class: `fx-card${fx.enabled ? '' : ' disabled'}` });

  const toggle = button(fx.enabled ? '●' : '○', () => engine.toggleEffect(fx.id), {
    class: 'mini',
    title: 'Ligar/desligar',
  });
  const up = button('▲', () => engine.moveEffect(fx.id, -1), { class: 'mini', title: 'Subir na cadeia' });
  const down = button('▼', () => engine.moveEffect(fx.id, 1), { class: 'mini', title: 'Descer na cadeia' });
  const del = button('🗑', () => engine.removeEffect(fx.id), { class: 'mini', title: 'Remover efeito' });

  card.append(
    el(
      'div',
      { class: 'fx-card-head' },
      el('span', { class: 'fx-card-title', text: fx.type }),
      el('div', { class: 'fx-card-actions' }, toggle, up, down, del),
    ),
  );

  const mixLabel = el('span', { class: 'field-value', text: fmt(fx.mix, true) });
  card.append(
    el(
      'div',
      { class: 'fx-param' },
      el('span', { class: 'field-label', text: 'Mix' }),
      slider({
        min: 0,
        max: 1,
        value: fx.mix,
        onInput: (v) => {
          engine.setEffectMix(fx.id, v);
          mixLabel.textContent = fmt(v, true);
        },
      }),
      mixLabel,
    ),
  );

  for (const p of fx.params) {
    const label = el('span', { class: 'field-value', text: fmt(p.value, p.percent) });
    card.append(
      el(
        'div',
        { class: 'fx-param' },
        el('span', { class: 'field-label', text: p.label }),
        slider({
          min: p.min,
          max: p.max,
          value: p.value,
          onInput: (v) => {
            engine.setEffectParam(fx.id, p.id, v);
            label.textContent = fmt(v, p.percent);
          },
        }),
        label,
      ),
    );
  }
  return card;
}
