/**
 * Grade de clipes: colunas dispáraveis no topo, uma linha por camada.
 *
 * Interação pensada para toque: um toque no clipe dispara e seleciona; não há
 * nada que dependa de hover. Para preencher a grade, seleciona-se uma mídia no
 * navegador e toca-se no slot vazio (arrastar também funciona no desktop, mas
 * não é o caminho principal porque o Safari do iPad não emite eventos de drag).
 */

import type { VJEngine } from '../engine/VJEngine';
import { BLEND_MODES, type CrossfadeGroup, type Layer } from '../engine/types';
import { button, clear, el, select, slider } from './dom';

export interface ClipGridHandles {
  root: HTMLElement;
  /** Mídia armada no navegador, aguardando um slot. */
  setPendingMedia: (mediaId: string | null) => void;
}

export function createClipGrid(engine: VJEngine): ClipGridHandles {
  const root = el('section', { class: 'grid-wrap' });
  const grid = el('div', { class: 'grid' });
  root.append(grid);

  let pendingMedia: string | null = null;

  const render = () => {
    clear(grid);
    const state = engine.state;
    const cols = state.columns.length;
    // Coluna 0 = controles de camada; +1 no fim para o botão de nova coluna.
    grid.style.gridTemplateColumns = `var(--layer-col) repeat(${cols}, var(--clip-col)) 56px`;

    // --- cabeçalho de colunas ---
    grid.append(el('div', { class: 'grid-corner', text: 'COMPOSITION' }));
    state.columns.forEach((col, i) => {
      const btn = button(
        col.name,
        () => {
          engine.triggerColumn(i);
        },
        {
          class: `col-head${state.activeColumn === i ? ' active' : ''}`,
          title: `Disparar coluna ${col.name}`,
        },
      );
      // Remoção fica atrás de um toque longo para não roubar o disparo.
      attachLongPress(btn, () => {
        if (confirm(`Remover a coluna ${col.name}?`)) engine.removeColumn(i);
      });
      grid.append(btn);
    });
    grid.append(button('+', () => engine.addColumn(), { class: 'col-head add' }));

    // --- linhas de camada ---
    for (const layer of state.layers) {
      grid.append(layerControls(engine, layer));
      for (let i = 0; i < cols; i++) {
        grid.append(clipCell(engine, layer, i, () => pendingMedia, () => setPending(null)));
      }
      grid.append(el('div', { class: 'grid-pad' }));
    }

    grid.append(
      el('div', { class: 'grid-footer' }, button('+ LAYER', () => engine.addLayer(), { class: 'btn' })),
    );
  };

  const setPending = (id: string | null) => {
    pendingMedia = id;
    root.classList.toggle('arming', id !== null);
  };

  engine.store.on('clips', render);
  engine.store.on('layers', render);
  engine.store.on('media', render);
  engine.store.on('transport', () => {
    // Só o destaque da coluna ativa muda aqui; redesenhar tudo seria caro.
    const heads = grid.querySelectorAll('.col-head');
    heads.forEach((h, i) => h.classList.toggle('active', engine.state.activeColumn === i));
  });
  engine.store.on('selection', () => {
    const cells = grid.querySelectorAll('.clip-cell');
    const sel = engine.state.selection;
    cells.forEach((c) => {
      const id = (c as HTMLElement).dataset.clipId;
      c.classList.toggle('selected', sel.kind === 'clip' && !!id && sel.clipId === id);
    });
  });

  render();
  return { root, setPendingMedia: setPending };
}

function layerControls(engine: VJEngine, layer: Layer): HTMLElement {
  const box = el('div', { class: 'layer-ctl' });

  const name = el('button', { class: 'layer-name', type: 'button', text: layer.name });
  name.addEventListener('click', () => engine.select({ kind: 'layer', layerId: layer.id }));
  attachLongPress(name, () => {
    const next = prompt('Nome da camada', layer.name);
    if (next) engine.setLayerProp(layer.id, 'name', next);
  });

  const opacity = slider({
    min: 0,
    max: 1,
    value: layer.opacity,
    onInput: (v) => {
      layer.opacity = v;
      opacityValue.textContent = `${Math.round(v * 100)}`;
      engine.persist();
    },
  });
  const opacityValue = el('span', { class: 'layer-opacity-value', text: `${Math.round(layer.opacity * 100)}` });

  const blend = select(BLEND_MODES, layer.blendMode, (m) => engine.setLayerBlend(layer.id, m));
  blend.classList.add('blend-select');

  const groups = el('div', { class: 'group-seg' });
  for (const g of ['A', 'master', 'B'] as CrossfadeGroup[]) {
    const b = button(g === 'master' ? 'M' : g, () => engine.setLayerProp(layer.id, 'group', g), {
      class: `seg${layer.group === g ? ' active' : ''}`,
      title: g === 'master' ? 'Sempre visível, fora do crossfader' : `Grupo ${g} do crossfader`,
    });
    groups.append(b);
  }

  const bypass = button('B', () => engine.setLayerProp(layer.id, 'bypassed', !layer.bypassed), {
    class: `mini${layer.bypassed ? ' on-danger' : ''}`,
    title: 'Bypass da camada',
  });
  const solo = button('S', () => engine.setLayerProp(layer.id, 'solo', !layer.solo), {
    class: `mini${layer.solo ? ' on-warn' : ''}`,
    title: 'Solo',
  });
  const clearBtn = button('✕', () => engine.clearLayer(layer.id), {
    class: 'mini',
    title: 'Parar esta camada',
  });
  const up = button('▲', () => engine.moveLayer(layer.id, -1), { class: 'mini', title: 'Subir' });
  const down = button('▼', () => engine.moveLayer(layer.id, 1), { class: 'mini', title: 'Descer' });
  const del = button('🗑', () => {
    if (confirm(`Remover ${layer.name}?`)) engine.removeLayer(layer.id);
  }, { class: 'mini', title: 'Remover camada' });

  // Três linhas em vez de quatro: a altura do bloco define a altura da linha da
  // grade, e uma linha a mais deixaria as células de clipe em retrato.
  box.append(
    el('div', { class: 'layer-row' }, name, el('div', { class: 'layer-badges' }, up, down, del)),
    el('div', { class: 'layer-row' }, opacity, opacityValue, bypass, solo, clearBtn),
    el('div', { class: 'layer-row' }, blend, groups),
  );
  return box;
}

function clipCell(
  engine: VJEngine,
  layer: Layer,
  column: number,
  getPending: () => string | null,
  consumePending: () => void,
): HTMLElement {
  const clip = layer.clips[column];
  const cell = el('div', {
    class: 'clip-cell',
    'data-clip-id': clip?.id ?? '',
  });
  if (clip && layer.activeClipId === clip.id) cell.classList.add('playing');
  const sel = engine.state.selection;
  if (clip && sel.kind === 'clip' && sel.clipId === clip.id) cell.classList.add('selected');

  if (clip) {
    if (clip.thumbnail) {
      cell.append(el('img', { class: 'clip-thumb', src: clip.thumbnail, alt: '', draggable: false }));
    } else {
      cell.append(el('div', { class: 'clip-thumb placeholder' }));
    }
    cell.append(el('span', { class: 'clip-name', text: clip.name }));
    if (clip.syncMode !== 'free') {
      cell.append(el('span', { class: 'clip-badge', text: clip.syncMode.toUpperCase() }));
    }

    const remove = button('×', () => engine.removeClip(layer.id, column), {
      class: 'clip-remove',
      title: 'Remover clipe do slot',
    });
    cell.append(remove);

    cell.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('.clip-remove')) return;
      engine.triggerClip(layer.id, clip.id);
      engine.select({ kind: 'clip', layerId: layer.id, clipId: clip.id });
    });
  } else {
    cell.classList.add('empty');
    cell.append(el('span', { class: 'clip-empty-hint', text: '+' }));
    cell.addEventListener('click', () => {
      const pending = getPending();
      if (!pending) return;
      engine.assignMedia(layer.id, column, pending);
      consumePending();
    });
  }

  // Arrastar continua funcionando fora do iPad, onde o ponteiro é preciso.
  cell.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    cell.classList.add('drop-target');
  });
  cell.addEventListener('dragleave', () => cell.classList.remove('drop-target'));
  cell.addEventListener('drop', (ev) => {
    ev.preventDefault();
    cell.classList.remove('drop-target');
    const mediaId = ev.dataTransfer?.getData('text/media-id');
    if (mediaId) engine.assignMedia(layer.id, column, mediaId);
  });

  return cell;
}

/**
 * Toque longo. O clique curto segue funcionando; o que dispara por toque longo
 * engole o `click` seguinte, senão remover uma coluna também a dispararia.
 */
function attachLongPress(node: HTMLElement, fn: () => void, ms = 550): void {
  let timer = 0;
  let fired = false;

  node.addEventListener('pointerdown', () => {
    fired = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      fired = true;
      fn();
    }, ms);
  });
  const cancel = () => {
    window.clearTimeout(timer);
    timer = 0;
  };
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('pointerleave', cancel);
  node.addEventListener(
    'click',
    (ev) => {
      if (!fired) return;
      fired = false;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    },
    true,
  );
}
