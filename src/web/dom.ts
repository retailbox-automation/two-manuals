/** Tiny DOM helper for the screens (no framework). */
type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown> & { class?: string; style?: string };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'class') {
        el.className = String(v);
      } else if (k === 'html') {
        el.innerHTML = String(v);
      } else if (v === true) {
        el.setAttribute(k, '');
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  append(el, children);
  return el;
}

function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Inline SVG from trusted constant markup (icons only). */
export function svg(markup: string): Element {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild!;
}

export const ICON_LOCK =
  '<svg viewBox="0 0 14 17" aria-hidden="true"><path d="M3.6 8 V5.4 a3.4 3.4 0 0 1 6.8 0 V8" stroke="#574c47" stroke-width="2.2" fill="none"/><rect x="1" y="7.2" width="12" height="9.3" rx="1.6" fill="#574c47"/><circle cx="7" cy="11.2" r="1.3" fill="#d9d1c8"/><rect x="6.45" y="11.4" width="1.1" height="2.6" rx=".5" fill="#d9d1c8"/></svg>';
export const ICON_CLOUD =
  '<svg viewBox="0 0 30 30" aria-hidden="true"><path d="M8.6 22.6 H22.4 a5 5 0 0 0 0.9 -9.9 a7.2 7.2 0 0 0 -13.9 -1.4 a5.7 5.7 0 0 0 -0.8 11.3 Z" fill="none" stroke="#1d4a85" stroke-width="1.9" stroke-linejoin="round"/></svg>';
export const ICON_ARROW =
  '<svg viewBox="0 0 18.5 10" aria-label="to" style="display:inline-block;width:18.5px;height:10px;margin:0 2px"><path d="M0.5 5.6 H17.2" stroke="#12151d" stroke-width="1.3" fill="none"/><path d="M13.4 2.2 L17.6 5.6 L13.4 9" stroke="#12151d" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>';
