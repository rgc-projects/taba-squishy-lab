// Install before the SDK and catalog modules evaluate on older Android WebViews.
function defineMissing(target: object, name: string, value: unknown) {
  if (!(name in target)) Object.defineProperty(target, name, { value, writable: true, configurable: true });
}

if (typeof window !== 'undefined') {
  defineMissing(window, 'globalThis', window);
  defineMissing(window, 'queueMicrotask', (callback: VoidFunction) => { void Promise.resolve().then(callback); });
}
defineMissing(Object, 'hasOwn', (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key));
defineMissing(Object, 'fromEntries', (entries: Iterable<readonly [PropertyKey, unknown]>) => {
  const result = {};
  for (const [key, value] of entries) {
    Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return result;
});

function at(this: ArrayLike<unknown>, index: number) {
  const i = Math.trunc(index) || 0;
  return this[i < 0 ? this.length + i : i];
}
defineMissing(Array.prototype, 'at', at);
defineMissing(String.prototype, 'at', at);
defineMissing(String.prototype, 'replaceAll', function (this: string, search: string | RegExp, replacement: string) {
  if (search instanceof RegExp && !search.global) throw new TypeError('Expected a global RegExp');
  const pattern = search instanceof RegExp ? search : new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
  return this.replace(pattern, replacement);
});
defineMissing(Promise, 'allSettled', (items: Iterable<unknown>) => Promise.all(Array.from(items, item =>
  Promise.resolve(item).then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason })))));

if (typeof Element !== 'undefined') {
  defineMissing(Element.prototype, 'replaceChildren', function (this: Element, ...nodes: (Node | string)[]) {
    this.textContent = '';
    this.append(...nodes);
  });
}
