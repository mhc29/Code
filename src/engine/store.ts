/**
 * Store observável mínimo.
 *
 * O estado é mutado no lugar (o renderer lê a cada frame, então cópias
 * imutáveis só gerariam lixo) e as mudanças são anunciadas por tópico para a
 * UI redesenhar apenas o que precisa.
 */

export type Topic =
  | 'composition'
  | 'layers'
  | 'clips'
  | 'selection'
  | 'transport'
  | 'media'
  | 'output';

type Listener = () => void;

export class Store<T extends object> {
  readonly state: T;
  private listeners = new Map<Topic, Set<Listener>>();
  private pending = new Set<Topic>();
  private flushScheduled = false;

  constructor(initial: T) {
    this.state = initial;
  }

  on(topic: Topic, fn: Listener): () => void {
    let set = this.listeners.get(topic);
    if (!set) {
      set = new Set();
      this.listeners.set(topic, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  }

  /**
   * Marca tópicos como sujos. As notificações são agrupadas num microtask para
   * que uma sequência de mutações gere um único redesenho.
   */
  emit(...topics: Topic[]): void {
    for (const t of topics) this.pending.add(t);
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      const topics = [...this.pending];
      this.pending.clear();
      for (const t of topics) {
        const set = this.listeners.get(t);
        if (!set) continue;
        for (const fn of [...set]) fn();
      }
    });
  }
}
