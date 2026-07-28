/**
 * Navegador de mídia.
 *
 * Importa arquivos e serve de fonte para preencher a grade. No iPad o fluxo é
 * "toca na mídia para armar, toca no slot vazio para soltar" — arrastar não
 * chega a acontecer no Safari touch.
 */

import type { VJEngine } from '../engine/VJEngine';
import { button, clear, el } from './dom';

export function createMediaBrowser(
  engine: VJEngine,
  onArm: (mediaId: string | null) => void,
): HTMLElement {
  const root = el('aside', { class: 'media-browser' });
  const list = el('div', { class: 'media-list' });

  const fileInput = el('input', {
    type: 'file',
    accept: 'video/*,.mp4,.mov,.webm,.m4v',
    multiple: true,
    class: 'hidden-input',
  });

  const status = el('span', { class: 'media-status' });

  fileInput.addEventListener('change', async () => {
    if (!fileInput.files?.length) return;
    const n = fileInput.files.length;
    status.textContent = `Importando ${n}…`;
    await engine.importFiles(fileInput.files);
    status.textContent = '';
    fileInput.value = '';
  });

  const importBtn = button('+ IMPORTAR VÍDEOS', () => fileInput.click(), { class: 'btn btn-wide' });

  let armed: string | null = null;

  const render = () => {
    clear(list);
    const items = engine.media.list();
    if (items.length === 0) {
      list.append(
        el('p', {
          class: 'media-empty',
          text: 'Nenhum vídeo ainda. Importe MP4/MOV/WebM — eles ficam salvos no dispositivo.',
        }),
      );
      return;
    }
    for (const item of items) {
      const card = el('div', {
        class: `media-card${armed === item.id ? ' armed' : ''}`,
        draggable: true,
      });
      card.append(
        item.thumbnail
          ? el('img', { class: 'media-thumb', src: item.thumbnail, alt: '', draggable: false })
          : el('div', { class: 'media-thumb placeholder' }),
        el('span', { class: 'media-name', text: item.name }),
        el('span', {
          class: 'media-meta',
          text: `${item.width}×${item.height} · ${item.duration.toFixed(1)}s`,
        }),
      );

      card.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('.media-remove')) return;
        armed = armed === item.id ? null : item.id;
        onArm(armed);
        render();
      });
      card.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('text/media-id', item.id);
      });

      const remove = button('×', async () => {
        if (!confirm(`Remover "${item.name}" da biblioteca?`)) return;
        await engine.media.remove(item.id);
        if (armed === item.id) {
          armed = null;
          onArm(null);
        }
        engine.store.emit('media');
      }, { class: 'media-remove', title: 'Remover da biblioteca' });
      card.append(remove);

      list.append(card);
    }
  };

  const hint = el('p', { class: 'media-hint' });
  const syncHint = () => {
    hint.textContent = armed
      ? 'Agora toque num slot vazio da grade.'
      : 'Toque numa mídia para armar, depois num slot vazio.';
    hint.classList.toggle('active', armed !== null);
  };

  const wrappedOnArm = (id: string | null) => {
    armed = id;
    onArm(id);
    syncHint();
  };

  root.append(
    el('div', { class: 'browser-head' }, el('h2', { text: 'MEDIA' }), status),
    importBtn,
    fileInput,
    hint,
    list,
  );

  engine.store.on('media', () => {
    render();
    syncHint();
  });
  render();
  syncHint();

  // Soltar arquivos direto na coluna de mídia.
  root.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    root.classList.add('drop-target');
  });
  root.addEventListener('dragleave', () => root.classList.remove('drop-target'));
  root.addEventListener('drop', async (ev) => {
    if (!ev.dataTransfer?.files.length) return;
    ev.preventDefault();
    root.classList.remove('drop-target');
    await engine.importFiles(ev.dataTransfer.files);
  });

  // Expõe o desarme para quem consumir a mídia armada ao preencher um slot.
  (root as HTMLElement & { disarm?: () => void }).disarm = () => wrappedOnArm(null);

  return root;
}
