import type { WebImportLayerNode } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import { createBehaviorEntry, type BaseNode } from '@repo/engine/nodes';
import { capturedControlBinding } from './capturedControlBinding';

type ScrollContainer = NonNullable<
  NonNullable<WebImportLayerNode['interaction']>['scrollContainer']
>;
type ResolvedControl = {
  id: string;
  action: 'previous' | 'next' | 'select';
  index?: number;
};
function scrollScript(
  data: Omit<ScrollContainer, 'controls' | 'selectionStyles'> & {
    resolvedControls: ResolvedControl[];
  },
): string {
  return `const data = ${JSON.stringify(data)};
const container = Array.from(el.children).find(child => child.classList.contains('crystal-children'));
if (!container) return;
const restores = [];
const remember = (element, properties) => {
  const values = properties.map(property => [property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]);
  const restore = () => values.forEach(([property, value, priority]) => value ? element.style.setProperty(property, value, priority) : element.style.removeProperty(property));
  restores.push(restore);
  return restore;
};
const previousLeft = container.scrollLeft;
const previousTop = container.scrollTop;
remember(container, ['overflow', 'direction', 'pointer-events', 'scrollbar-width', 'scroll-behavior', 'scroll-snap-type', 'overflow-anchor']);
const rtl = data.left < 0 || data.stops.some(stop => stop.left < 0);
container.style.overflow = 'auto';
container.style.direction = rtl ? 'rtl' : 'ltr';
container.style.pointerEvents = 'auto';
container.style.scrollbarWidth = 'none';
container.style.scrollBehavior = 'auto';
container.style.scrollSnapType = 'none';
container.style.overflowAnchor = 'none';
const placements = new Map();
const syncPlacements = () => {
  for (const placement of Array.from(container.children)) {
    if (!(placement instanceof HTMLElement) || !placement.classList.contains('crystal-node') || placements.has(placement)) continue;
    const value = placement.style.getPropertyValue('translate');
    const priority = placement.style.getPropertyPriority('translate');
    placements.set(placement, () => value ? placement.style.setProperty('translate', value, priority) : placement.style.removeProperty('translate'));
    placement.style.translate = data.left + 'px ' + data.top + 'px';
  }
  for (const [placement, restore] of placements) {
    if (placement.parentElement === container) continue;
    restore();
    placements.delete(placement);
  }
};
const extent = document.createElement('div');
extent.setAttribute('aria-hidden', 'true');
extent.style.cssText = 'position:absolute;top:0;pointer-events:none;width:' + data.width + 'px;height:' + data.height + 'px;' + (rtl ? 'right:0' : 'left:0');
container.append(extent);
syncPlacements();
const placementObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(syncPlacements);
placementObserver?.observe(container, { childList: true });
let index = data.initialIndex;
const publish = () => container.dispatchEvent(new CustomEvent('crystal-imported-scroll-state', { detail: index }));
const reconcileLoop = () => {
  if (!data.loop || data.stops.length < 2) return;
  const first = data.stops[0];
  const last = data.stops[data.stops.length - 1];
  const axis = Math.abs(last.left - first.left) >= Math.abs(last.top - first.top) ? 'left' : 'top';
  const property = axis === 'left' ? 'scrollLeft' : 'scrollTop';
  const sign = Math.sign(last[axis] - first[axis]);
  const span = Math.abs(last[axis] - first[axis]);
  const firstStep = Math.abs(data.stops[1][axis] - first[axis]);
  const lastStep = Math.abs(last[axis] - data.stops[data.stops.length - 2][axis]);
  const period = span + (firstStep + lastStep) / 2;
  if (!sign || !period) return;
  const offset = (container[property] - first[axis]) * sign;
  if (offset < -firstStep / 2) container[property] += sign * period;
  else if (offset > span + lastStep / 2) container[property] -= sign * period;
};
const nearest = () => {
  reconcileLoop();
  let distance = Infinity;
  data.stops.forEach((stop, candidate) => {
    const next = Math.hypot(stop.left - container.scrollLeft, stop.top - container.scrollTop);
    if (next < distance) { distance = next; index = candidate; }
  });
  publish();
};
const select = next => {
  index = data.loop ? (next + data.stops.length) % data.stops.length : Math.max(0, Math.min(data.stops.length - 1, next));
  const stop = data.stops[index];
  container.scrollLeft = stop.left;
  container.scrollTop = stop.top;
  publish();
};
${capturedControlBinding(
  'data.resolvedControls',
  `nearest();
  select(control.action === 'select' ? control.index : index + (control.action === 'next' ? 1 : -1));`,
)}
container.addEventListener('scroll', nearest, { passive: true });
container.scrollLeft = data.left;
container.scrollTop = data.top;
publish();
return () => {
  container.removeEventListener('scroll', nearest);
  releaseControls();
  placementObserver?.disconnect();
  placements.forEach(restore => restore());
  placements.clear();
  extent.remove();
  restores.reverse().forEach(restore => restore());
  container.scrollLeft = previousLeft;
  container.scrollTop = previousTop;
};`;
}

function selectionScript(
  data: ScrollContainer,
  style: NonNullable<ScrollContainer['selectionStyles']>[number],
  fillProperty: string,
): string {
  return `const owner = crystal.el(crystal.refs.owner);
const container = owner && Array.from(owner.children).find(child => child.classList.contains('crystal-children'));
if (!container) return;
const stops = ${JSON.stringify(data.stops)};
const states = ${JSON.stringify(style.states)};
const fillProperty = ${JSON.stringify(fillProperty)};
const values = ['opacity', fillProperty].map(property => [property, el.style.getPropertyValue(property), el.style.getPropertyPriority(property)]);
const reset = () => values.forEach(([property, value, priority]) => value ? el.style.setProperty(property, value, priority) : el.style.removeProperty(property));
const update = index => {
  reset();
  const state = states.find(state => state.index === index);
  if (state?.opacity !== undefined) el.style.opacity = String(state.opacity);
  if (state?.backgroundColor) {
    const { r, g, b, a } = state.backgroundColor;
    el.style.setProperty(fillProperty, 'rgba(' + r * 255 + ',' + g * 255 + ',' + b * 255 + ',' + a + ')');
  }
};
const changed = event => update(event.detail);
container.addEventListener('crystal-imported-scroll-state', changed);
let nearest = ${data.initialIndex};
let distance = Infinity;
stops.forEach((stop, index) => {
  const next = Math.hypot(stop.left - container.scrollLeft, stop.top - container.scrollTop);
  if (next < distance) { distance = next; nearest = index; }
});
update(nearest);
return () => { container.removeEventListener('crystal-imported-scroll-state', changed); reset(); };`;
}

/** References are resolved after every editable source layer has its native id. */
export function applyLocalScrollBehaviors(
  nodes: readonly BaseNode[],
  sources: ReadonlyMap<string, WebImportLayerNode>,
  warnings: ImportWarning[],
): ReadonlySet<string> {
  const byKey = new Map<number, BaseNode>();
  for (const node of nodes) {
    const key = sources.get(node.id)?.interaction?.sourceKey;
    if (key !== undefined) byKey.set(key, node);
  }
  const implementedControls = new Set<string>();
  for (const node of nodes) {
    const data = sources.get(node.id)?.interaction?.scrollContainer;
    if (!data) continue;
    const warn = (reason: string) =>
      warnings.push({ nodeId: node.id, feature: 'Interaction', reason });
    if (!node.components.children) {
      warn(`Local scroll owner "${node.name}" is not a container`);
      continue;
    }
    const resolvedControls: ResolvedControl[] = [];
    const nodeRefs: Record<string, string> = {};
    for (const control of data.controls) {
      const target = byKey.get(control.sourceKey);
      if (!target) {
        warn(
          `Local scroll control ${control.sourceKey} was not captured for "${node.name}"`,
        );
        continue;
      }
      const alias = `control${resolvedControls.length}`;
      nodeRefs[alias] = target.id;
      resolvedControls.push({
        id: alias,
        action: control.action,
        ...(control.index === undefined ? {} : { index: control.index }),
      });
      implementedControls.add(target.id);
    }
    for (const style of data.selectionStyles ?? []) {
      const target = byKey.get(style.sourceKey);
      if (!target) {
        warn(
          `Local scroll selection style ${style.sourceKey} was not captured for "${node.name}"`,
        );
        continue;
      }
      const solid = sources
        .get(target.id)
        ?.fills.some((fill) => fill.type === 'solid' && fill.color.a > 0);
      target.components.behavior = {
        entries: [
          ...(target.components.behavior?.entries ?? []),
          createBehaviorEntry({
            kind: 'scroll',
            title: 'Imported scroll selection',
            nodeRefs: { owner: node.id },
            js: selectionScript(
              data,
              style,
              solid ? '--crystal-fill' : 'background-color',
            ),
          }),
        ],
      };
    }
    const {
      controls: _controls,
      selectionStyles: _selectionStyles,
      ...geometry
    } = data;
    node.components.behavior = {
      entries: [
        ...(node.components.behavior?.entries ?? []),
        createBehaviorEntry({
          kind: 'scroll',
          title: 'Imported local scroll',
          nodeRefs,
          js: scrollScript({ ...geometry, resolvedControls }),
        }),
      ],
    };
  }
  return implementedControls;
}
