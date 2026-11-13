import type { WebImportLayerNode } from '@repo/api-contracts';
import type { ImportWarning } from '@repo/engine/import';
import { createBehaviorEntry, type BaseNode } from '@repo/engine/nodes';
import { capturedScrollPinScript } from './capturedScrollPin';
import { applyLocalScrollBehaviors } from './convertLocalScroll';
import {
  applyScrollSceneBehaviors,
  type ConvertedScrollScene,
} from './convertScrollScenes';

function anchorScript(targetId: string | null): string {
  return `const previousRole = el.getAttribute('role');
const previousTabIndex = el.getAttribute('tabindex');
el.setAttribute('role', 'link');
el.setAttribute('tabindex', '0');
const activate = (event) => {
  if (event.defaultPrevented) return;
  if (event.type === 'keydown' && (event.key !== 'Enter' || event.repeat)) return;
  if (event.type === 'click' && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
  const target = ${targetId === null ? 'null' : 'crystal.el(crystal.refs.target)'};
  ${targetId === null ? '' : 'if (!target) return;'}
  event.preventDefault();
  ${targetId === null ? "window.scrollTo({ top: 0, behavior: 'auto' });" : "window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top, behavior: 'auto' });"}
};
el.addEventListener('click', activate);
el.addEventListener('keydown', activate);
return () => {
  el.removeEventListener('click', activate);
  el.removeEventListener('keydown', activate);
  if (previousRole === null) el.removeAttribute('role'); else el.setAttribute('role', previousRole);
  if (previousTabIndex === null) el.removeAttribute('tabindex'); else el.setAttribute('tabindex', previousTabIndex);
};`;
}

function positionScript(
  top: number,
  containerId?: string,
  bottom?: number,
): string {
  return `${capturedScrollPinScript({ top, bottom, container: !!containerId })}
return () => pin.dispose();`;
}

function applyCssStates(node: BaseNode, source: WebImportLayerNode): void {
  const interaction = source.interaction;
  if (!interaction?.states?.length) return;
  const hasSolidFill = source.fills.some(
    (fill) => fill.type === 'solid' && fill.color.a > 0,
  );
  const css = interaction.states
    .map((state) => {
      const selector = `&${state.hover ? ':hover' : ':not(:hover)'}${state.active ? ':active' : ':not(:active)'}${state.focusVisible ? ':focus-visible' : ':not(:focus-visible)'}`;
      const declarations: string[] = [];
      if (state.opacity !== undefined)
        declarations.push(`opacity:${state.opacity}`);
      if (state.backgroundColor) {
        const { r, g, b, a } = state.backgroundColor;
        declarations.push(
          `${hasSolidFill ? '--crystal-fill' : 'background-color'}:rgba(${r * 255},${g * 255},${b * 255},${a})`,
        );
      }
      if (state.transform)
        declarations.push(`transform:matrix(${state.transform.join(',')})`);
      if (state.transformOrigin)
        declarations.push(
          `transform-origin:${state.transformOrigin.map((value) => `${value}px`).join(' ')}`,
        );
      return declarations.length
        ? `${selector}{${declarations.join(';')}}`
        : '';
    })
    .join('');
  if (!css) return;
  node.components.behavior = {
    entries: [
      ...(node.components.behavior?.entries ?? []),
      createBehaviorEntry({
        kind: 'custom',
        title: 'Imported CSS states',
        css,
        ...(interaction.focusable
          ? {
              js: `if (el.hasAttribute('tabindex')) return;
el.setAttribute('tabindex', '0');
return () => el.removeAttribute('tabindex');`,
            }
          : {}),
      }),
    ],
  };
}

/** Resolve source references after conversion has assigned every imported node its id. */
export function applyCapturedBehaviors(
  nodes: readonly BaseNode[],
  sourceById: ReadonlyMap<string, WebImportLayerNode>,
  warnings: ImportWarning[],
  scrollScenes: ReadonlyMap<string, ConvertedScrollScene> = new Map(),
): void {
  const implementedControls = new Set([
    ...applyLocalScrollBehaviors(nodes, sourceById, warnings),
    ...applyScrollSceneBehaviors(nodes, sourceById, scrollScenes, warnings),
  ]);
  const targets = new Map<string, { id: string; order: number }>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const bySourceKey = new Map<number, string>();
  for (const node of nodes) {
    const source = sourceById.get(node.id)?.interaction;
    const domId = source?.domId;
    // Capture keys retain DOM traversal order even when paint ordering changes.
    const order = source?.sourceKey ?? Number.MAX_SAFE_INTEGER;
    if (domId && (!targets.has(domId) || order < targets.get(domId)!.order))
      targets.set(domId, { id: node.id, order });
    if (source?.sourceKey !== undefined && !bySourceKey.has(source.sourceKey))
      bySourceKey.set(source.sourceKey, node.id);
  }
  for (const node of nodes) {
    const source = sourceById.get(node.id);
    if (!source?.interaction) continue;
    const interaction = source.interaction;
    const warn = (reason: string) =>
      warnings.push({
        nodeId: node.id,
        feature: 'Interaction',
        reason: `${reason} for "${source.name || source.kind}"`,
      });
    for (const reason of interaction.unsupported ?? []) {
      if (
        implementedControls.has(node.id) &&
        reason === 'Control handlers and alternate UI states were not captured'
      )
        continue;
      warn(reason);
    }
    const position = interaction.position;
    if (
      position &&
      !scrollScenes.has(node.id) &&
      !node.components.componentVariant
    ) {
      let ancestor = node.parentId ? byId.get(node.parentId) : undefined;
      let unsafe = !!node.components.transform.rotation;
      while (ancestor && !unsafe) {
        // The page clips at its own edge. Intermediate clips also identify
        // unfolded scroll scenes, where replaying source pinning would be false.
        unsafe =
          !!ancestor.components.transform.rotation ||
          (ancestor.parentId !== null &&
            !!ancestor.components.children?.clipContent);
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
      }
      const containerId =
        position.containerSourceKey === undefined
          ? undefined
          : bySourceKey.get(position.containerSourceKey);
      if (unsafe || (position.kind === 'sticky' && !containerId)) {
        warn(
          'Fixed/sticky positioning in clipped, transformed or unfolded content kept at its captured position',
        );
      } else {
        node.components.behavior = {
          entries: [
            ...(node.components.behavior?.entries ?? []),
            createBehaviorEntry({
              kind: 'scroll',
              title: `Imported ${position.kind} header`,
              ...(position.kind === 'sticky' && containerId
                ? { nodeRefs: { container: containerId } }
                : {}),
              js: positionScript(
                position.top,
                position.kind === 'sticky' ? containerId : undefined,
                position.kind === 'fixed' ? position.bottom : undefined,
              ),
            }),
          ],
        };
      }
    }
    if (interaction.href === undefined || interaction.opaqueControl) continue;
    let url: URL;
    try {
      url = new URL(interaction.href);
      if (!['http:', 'https:', 'file:', 'about:'].includes(url.protocol)) {
        warn(
          'Unsafe or unsupported link scheme is unavailable in imported interactions',
        );
        continue;
      }
      const documentUrl = new URL(interaction.documentUrl ?? '');
      const fragment = url.hash;
      const hasFragment = url.href.includes('#');
      url.hash = '';
      documentUrl.hash = '';
      if (url.href !== documentUrl.href) {
        warn(
          'External or cross-page link is unavailable in imported interactions',
        );
        continue;
      }
      if (!hasFragment) {
        warn(
          'Same-page navigation without a fragment is unavailable in imported interactions',
        );
        continue;
      }
      let targetId: string | null = null;
      if (fragment && fragment !== '#') {
        const domId = decodeURIComponent(fragment.slice(1));
        targetId = targets.get(domId)?.id ?? null;
        if (!targetId) {
          warn('Same-document link target was not captured');
          continue;
        }
      }
      node.components.behavior = {
        entries: [
          ...(node.components.behavior?.entries ?? []),
          createBehaviorEntry({
            kind: 'press',
            title: 'Imported page anchor',
            ...(targetId ? { nodeRefs: { target: targetId } } : {}),
            css: '&{cursor:pointer}&:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
            js: anchorScript(targetId),
          }),
        ],
      };
    } catch {
      warn('Malformed or unsafe link is unavailable in imported interactions');
    }
  }
  for (const node of nodes) {
    const source = sourceById.get(node.id);
    if (source) applyCssStates(node, source);
  }
}
