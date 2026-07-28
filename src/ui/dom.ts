/** Helpers de DOM — pequenos o bastante para não virarem um framework. */

type Attrs = Record<string, string | number | boolean | undefined | null>;
type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'html') node.innerHTML = String(v);
    else if (k.startsWith('data-') || k.startsWith('aria-')) node.setAttribute(k, String(v));
    else if (k in node) (node as unknown as Record<string, unknown>)[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

/** Botão com alvo de toque adequado e sem atraso de 300 ms. */
export function button(
  label: string | Node,
  onTap: (ev: Event) => void,
  attrs: Attrs = {},
): HTMLButtonElement {
  const b = el('button', { type: 'button', ...attrs });
  b.append(typeof label === 'string' ? document.createTextNode(label) : label);
  b.addEventListener('click', (ev) => {
    ev.preventDefault();
    onTap(ev);
  });
  return b;
}

export interface SliderOptions {
  min: number;
  max: number;
  value: number;
  step?: number;
  vertical?: boolean;
  onInput: (value: number) => void;
}

/** Slider baseado em `<input type=range>` — o que melhor responde a toque no Safari. */
export function slider(opts: SliderOptions): HTMLInputElement {
  const input = el('input', {
    type: 'range',
    min: String(opts.min),
    max: String(opts.max),
    step: String(opts.step ?? (opts.max - opts.min) / 1000),
    value: String(opts.value),
    class: opts.vertical ? 'slider slider-v' : 'slider',
  });
  input.addEventListener('input', () => opts.onInput(Number(input.value)));
  return input;
}

export function select<T extends string>(
  options: readonly T[],
  value: T,
  onChange: (v: T) => void,
  labels?: Record<string, string>,
): HTMLSelectElement {
  const s = el('select', { class: 'select' });
  for (const o of options) {
    s.append(el('option', { value: o, selected: o === value, text: labels?.[o] ?? o }));
  }
  s.addEventListener('change', () => onChange(s.value as T));
  return s;
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Rótulo + controle numa linha, o par mais repetido nos painéis. */
export function field(label: string, control: Node, valueText?: string): HTMLElement {
  return el(
    'label',
    { class: 'field' },
    el('span', { class: 'field-label', text: label }),
    control,
    valueText !== undefined ? el('span', { class: 'field-value', text: valueText }) : null,
  );
}

export function fmt(v: number, percent = false): string {
  if (percent) return `${Math.round(v * 100)}%`;
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(1);
  return v.toFixed(2);
}
