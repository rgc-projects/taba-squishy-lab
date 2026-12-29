import { vi } from 'vitest';

// For UI wiring in the Node test runner. Only nodes built with createElement
// are searchable (tag, .class or #id). Static innerHTML stays a string.
class Control extends EventTarget {
  constructor(readonly tag: string) { super(); }
  parentElement?: Control;
  private nodes: (Control | string)[] = [];
  private attributes = new Map<string, string>();
  className = '';
  id = '';
  private markup = '';
  private text = '';
  open = false;
  disabled = false;
  hidden = false;
  dataset = {};
  style = { setProperty() {} };
  onclick?: (event: Event) => void;

  classList = {
    contains: (name: string) => this.className.split(' ').includes(name),
    add: (name: string) => this.classList.toggle(name, true),
    remove: (name: string) => this.classList.toggle(name, false),
    toggle: (name: string, force = !this.classList.contains(name)) => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (force) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
    },
  };

  setAttribute(key: string, value: string) { this.attributes.set(key, value); }
  getAttribute(key: string) { return this.attributes.get(key) ?? null; }
  get children() { return this.nodes.filter(node => node instanceof Control); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get innerHTML() { return this.markup; }
  set innerHTML(markup: string) {
    this.textContent = markup.replace(/<[^>]+>/g, '');
    this.markup = markup;
  }
  get textContent(): string {
    return this.text + this.nodes.map(node => typeof node === 'string' ? node : node.textContent).join('');
  }
  set textContent(text: string) {
    this.nodes = [];
    this.markup = '';
    this.text = text;
  }

  private insert(index: number, nodes: (Control | string)[]) {
    for (const node of nodes) if (node instanceof Control) node.parentElement = this;
    this.nodes.splice(index, 0, ...nodes);
  }
  append(...nodes: (Control | string)[]) { this.insert(this.nodes.length, nodes); }
  appendChild(node: Control) { this.append(node); return node; }
  add(option: Control) { this.append(option); }
  prepend(...nodes: Control[]) { this.insert(0, nodes); }
  after(...nodes: Control[]) { this.parentElement!.insert(this.parentElement!.nodes.indexOf(this) + 1, nodes); }
  remove() {
    const index = this.parentElement?.nodes.indexOf(this) ?? -1;
    if (index >= 0) this.parentElement!.nodes.splice(index, 1);
  }
  replaceChildren(...nodes: (Control | string)[]) { this.textContent = ''; this.append(...nodes); }

  querySelectorAll(selector: string): Control[] {
    const matches: Control[] = [];
    for (const child of this.children) {
      if (selector === child.tag || selector === '#' + child.id || (selector === '[data-step]' && 'step' in child.dataset) ||
          (selector.startsWith('.') && child.classList.contains(selector.slice(1)))) matches.push(child);
      matches.push(...child.querySelectorAll(selector));
    }
    return matches;
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
  click() {
    if (this.disabled) return;
    const event = new Event('click');
    this.dispatchEvent(event);
    this.onclick?.(event);
  }
  focus() { Object.assign(document, { activeElement: this }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

export function mockDom(): HTMLElement {
  vi.stubGlobal('Option', class extends Control {
    constructor(label: string, readonly value: string) { super('option'); this.textContent = label; }
  });
  vi.stubGlobal('document', {
    documentElement: new Control('html'), body: new Control('body'), createElement: (tag: string) => new Control(tag),
  });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  return document.createElement('div');
}
