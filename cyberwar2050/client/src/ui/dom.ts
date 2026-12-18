// Tiny DOM helpers with write caching so per-frame HUD updates only touch the DOM on change.

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  parent?: HTMLElement | null,
  html?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html !== undefined) el.innerHTML = html;
  if (parent) parent.appendChild(el);
  return el;
}

const textCache = new WeakMap<HTMLElement, string>();
type El = HTMLElement | SVGElement;
const styleCache = new WeakMap<El, Map<string, string>>();
const classCache = new WeakMap<HTMLElement, Map<string, boolean>>();

export function setText(el: HTMLElement, text: string): void {
  if (textCache.get(el) === text) return;
  textCache.set(el, text);
  el.textContent = text;
}

export function setHtml(el: HTMLElement, html: string): void {
  if (textCache.get(el) === html) return;
  textCache.set(el, html);
  el.innerHTML = html;
}

export function setStyle(el: El, prop: string, value: string): void {
  let m = styleCache.get(el);
  if (!m) {
    m = new Map();
    styleCache.set(el, m);
  }
  if (m.get(prop) === value) return;
  m.set(prop, value);
  el.style.setProperty(prop, value);
}

export function toggle(el: HTMLElement, cls: string, on: boolean): void {
  let m = classCache.get(el);
  if (!m) {
    m = new Map();
    classCache.set(el, m);
  }
  if (m.get(cls) === on) return;
  m.set(cls, on);
  el.classList.toggle(cls, on);
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
