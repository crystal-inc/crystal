interface CapturedScrollPin {
  readonly top: number;
  readonly bottom?: number;
  readonly range?: number;
  readonly container?: boolean;
}

/** Keep pinning on the browser's scrolling thread; handlers only choose UI state. */
export function capturedScrollPinScript(options: CapturedScrollPin): string {
  return `const pin = (() => {
  const placement = el.parentElement;
  if (!placement) return;
  const container = ${options.container ? 'crystal.el(crystal.refs.container)' : 'null'};
  ${options.container ? 'if (!container) return;' : ''}
  const main = placement.closest('main');
  const restored = [];
  const remember = (element, names) => {
    for (const name of names) restored.push([element, name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name)]);
  };
  remember(placement, ['min-height', 'pointer-events']);
  remember(el, ['position', 'top', 'bottom', 'height', 'margin-top', 'pointer-events']);
  const set = (element, name, value) => {
    if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
  };
  const naturalTop = () => placement.getBoundingClientRect().top + window.scrollY;
  let layoutChanged = null;
  let mutation = null;
  let observed = [];
  const trackAncestors = () => {
    const next = [];
    for (const start of [placement, container]) {
      for (let current = start; current; current = current.parentElement) {
        if (!next.includes(current)) next.push(current);
        if (current === main) break;
      }
    }
    if (next.length === observed.length && next.every((element, index) => element === observed[index])) return;
    mutation?.disconnect();
    for (const element of next) mutation?.observe(element, { attributes: true, attributeFilter: ['style'], childList: true });
    observed = next;
  };
  const refresh = () => {
    trackAncestors();
    const height = parseFloat(placement.style.height);
    if (!Number.isFinite(height)) return;
    const natural = naturalTop();
    let layoutTop = 0;
    for (let current = placement; current; current = current.offsetParent) layoutTop += current.offsetTop;
    const inset = ${options.bottom === undefined ? JSON.stringify(options.top) : `window.innerHeight - ${JSON.stringify(options.bottom)} - height`};
    const extent = ${options.container ? 'container.getBoundingClientRect().bottom + window.scrollY - natural' : options.range === undefined ? '(main ? main.getBoundingClientRect().height : height) - natural' : `${JSON.stringify(options.range)} + height`};
    set(el, 'position', 'sticky');
    set(el, 'top', (inset - (natural - layoutTop)) + 'px');
    set(el, 'bottom', 'auto');
    set(el, 'height', height + 'px');
    set(el, 'margin-top', ${!options.container && options.range === undefined ? "(inset - natural) + 'px'" : "'0px'"});
    set(el, 'pointer-events', 'auto');
    set(placement, 'pointer-events', 'none');
    // The model retains the authored box; this transient extent supplies the
    // sticky containing block without competing with the layout writer's height.
    set(placement, 'min-height', Math.max(height, extent) + 'px');
    layoutChanged?.();
  };
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
  resize?.observe(placement);
  if (container) resize?.observe(container);
  if (main) resize?.observe(main);
  mutation = typeof MutationObserver === 'undefined' ? null : new MutationObserver(refresh);
  window.addEventListener('resize', refresh);
  refresh();
  return { placement, naturalTop, onLayout(callback) { layoutChanged = callback; }, dispose() {
    layoutChanged = null;
    observed = [];
    resize?.disconnect();
    mutation?.disconnect();
    window.removeEventListener('resize', refresh);
    for (const [element, name, value, priority] of restored) {
      if (value) element.style.setProperty(name, value, priority);
      else element.style.removeProperty(name);
    }
  } };
})();
if (!pin) return;`;
}
