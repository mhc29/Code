/**
 * Biblioteca de mídia.
 *
 * Os arquivos importados ficam em IndexedDB como Blob, então a composição
 * sobrevive a um reload sem pedir os arquivos de novo — que é o mínimo aceitável
 * quando se está tocando ao vivo e o Safari decide recarregar a aba.
 */

import type { MediaItem } from '../types';

const DB_NAME = 'arena-vj';
const DB_VERSION = 1;
const STORE_BLOBS = 'blobs';
const STORE_META = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS);
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB indisponível'));
  });
}

function tx<T>(
  db: IDBDatabase,
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Falha no IndexedDB'));
  });
}

let mediaCounter = 0;

export class MediaLibrary {
  private items = new Map<string, MediaItem>();
  private db: IDBDatabase | null = null;
  /** Se o IndexedDB falhar (modo privado, cota), seguimos só em memória. */
  private persistent = true;

  async init(): Promise<void> {
    try {
      this.db = await openDb();
      const ids = await tx<string[]>(this.db, STORE_META, 'readonly', (s) =>
        s.getAllKeys() as IDBRequest<string[]>,
      );
      const metas = await tx<MediaItem[]>(this.db, STORE_META, 'readonly', (s) => s.getAll());
      for (let i = 0; i < metas.length; i++) {
        const meta = metas[i];
        const blob = await tx<Blob | undefined>(this.db, STORE_BLOBS, 'readonly', (s) =>
          s.get(ids[i]),
        );
        if (!blob) continue;
        meta.objectUrl = URL.createObjectURL(blob);
        this.items.set(meta.id, meta);
        const n = Number(meta.id.replace(/\D/g, ''));
        if (Number.isFinite(n)) mediaCounter = Math.max(mediaCounter, n);
      }
    } catch (err) {
      this.persistent = false;
      console.warn('[media] persistência desabilitada:', err);
    }
  }

  list(): MediaItem[] {
    return [...this.items.values()];
  }

  get(id: string): MediaItem | undefined {
    return this.items.get(id);
  }

  /** Importa um arquivo, extrai metadados e miniatura, e persiste. */
  async add(file: File): Promise<MediaItem> {
    const id = `m${++mediaCounter}`;
    const objectUrl = URL.createObjectURL(file);
    const probe = await probeVideo(objectUrl);
    const item: MediaItem = {
      id,
      name: file.name.replace(/\.[^.]+$/, ''),
      mimeType: file.type || 'video/mp4',
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
      thumbnail: probe.thumbnail,
      objectUrl,
    };
    this.items.set(id, item);

    if (this.db && this.persistent) {
      try {
        await tx(this.db, STORE_BLOBS, 'readwrite', (s) => s.put(file, id));
        const { objectUrl: _drop, ...meta } = item;
        await tx(this.db, STORE_META, 'readwrite', (s) => s.put(meta, id));
      } catch (err) {
        console.warn('[media] falha ao persistir', file.name, err);
      }
    }
    return item;
  }

  async remove(id: string): Promise<void> {
    const item = this.items.get(id);
    if (item?.objectUrl) URL.revokeObjectURL(item.objectUrl);
    this.items.delete(id);
    if (!this.db) return;
    try {
      await tx(this.db, STORE_BLOBS, 'readwrite', (s) => s.delete(id));
      await tx(this.db, STORE_META, 'readwrite', (s) => s.delete(id));
    } catch (err) {
      console.warn('[media] falha ao remover', id, err);
    }
  }
}

interface Probe {
  duration: number;
  width: number;
  height: number;
  thumbnail: string | null;
}

/** Lê duração/dimensões e captura um quadro para a miniatura. */
function probeVideo(url: string): Promise<Probe> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = 'anonymous';

    const fallback: Probe = { duration: 0, width: 0, height: 0, thumbnail: null };
    // Um arquivo corrompido não pode travar a importação da fila inteira.
    const timer = window.setTimeout(() => finish(fallback), 8000);

    const finish = (p: Probe) => {
      window.clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      resolve(p);
    };

    v.onloadedmetadata = () => {
      const meta = {
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        width: v.videoWidth,
        height: v.videoHeight,
      };
      // Um quadro logo no início costuma ser preto; 10% adiante rende melhor.
      v.currentTime = Math.min(meta.duration * 0.1, 2);
      v.onseeked = () => {
        let thumbnail: string | null = null;
        try {
          const canvas = document.createElement('canvas');
          const w = 160;
          const h = Math.max(1, Math.round((w * meta.height) / Math.max(meta.width, 1)));
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(v, 0, 0, w, h);
            thumbnail = canvas.toDataURL('image/jpeg', 0.6);
          }
        } catch {
          thumbnail = null;
        }
        finish({ ...meta, thumbnail });
      };
    };
    v.onerror = () => finish(fallback);
    v.src = url;
  });
}
