import { canonicalizeFlexState } from '../layout/flex/canonicalizeFlexState';
import { resolveFlexLayout } from '../layout/flex/resolveFlexLayout';
import { resolveConstraints } from '../layout/resolveConstraints';
import type { FlexGeometry } from '../layout/flex/types';
import type { ResponsiveDocument, ResponsiveNode } from './responsiveModel';

export interface ResponsiveTextMetrics {
  readonly width: number;
  readonly height: number;
  readonly firstLineHeight: number;
  readonly baselineOffset?: number;
}
export type ResponsiveGeometry = Map<string, FlexGeometry>;
export type MeasureResponsiveText = (
  node: ResponsiveNode,
  current: Readonly<FlexGeometry>,
) => ResponsiveTextMetrics | undefined;

export function createResponsiveGeometry(
  model: ResponsiveDocument,
): ResponsiveGeometry {
  return new Map(model.nodes.map((node) => [node.key, { ...node.source }]));
}

/** One top-down allocation + bottom-up intrinsic pass, using the native solver. */
export function resolveResponsiveLayoutPass(
  model: ResponsiveDocument,
  geometry: ResponsiveGeometry,
  viewportWidth: number,
  measure?: MeasureResponsiveText,
): boolean {
  const nodes = new Map(model.nodes.map((node) => [node.key, node]));
  const previous = new Map(geometry);
  const flowText = new Set(
    model.nodes
      .filter((node) => node.flex)
      .flatMap((node) =>
        node.children.filter(
          (key) => nodes.get(key)?.item?.participation !== 'absolute',
        ),
      ),
  );
  const differs = (before: FlexGeometry, after: FlexGeometry): boolean =>
    Math.abs(before.x - after.x) > 0.001 ||
    Math.abs(before.y - after.y) > 0.001 ||
    Math.abs(before.width - after.width) > 0.001 ||
    Math.abs(before.height - after.height) > 0.001;
  const set = (key: string, next: FlexGeometry): void => {
    if (differs(geometry.get(key)!, next)) geometry.set(key, next);
  };
  const singleRoot = model.roots.length === 1 ? model.roots[0] : undefined;
  if (singleRoot && geometry.has(singleRoot)) {
    const current = geometry.get(singleRoot)!;
    set(singleRoot, { ...current, width: Math.max(0, viewportWidth) });
  }
  const metrics = new Map<string, ResponsiveTextMetrics>();
  const measureText = (node: ResponsiveNode): void => {
    if (!node.text || !measure) return;
    const current = geometry.get(node.key)!;
    const result = measure(node, current);
    if (!result) return;
    metrics.set(node.key, result);
    const mode = node.text.autoResize;
    // Flex commits fractional geometry; whole-pixel ceilings would move siblings.
    const extent = (value: number) =>
      flowText.has(node.key) ? value : Math.ceil(value);
    set(node.key, {
      ...current,
      width:
        mode === 'auto-width' || mode === 'auto-both'
          ? extent(result.width)
          : current.width,
      height:
        mode === 'auto-width'
          ? extent(result.firstLineHeight)
          : mode === 'auto-height' || mode === 'auto-both'
            ? extent(result.height)
            : current.height,
    });
  };
  const solveFlex = (node: ResponsiveNode): void => {
    if (!node.flex) return;
    const current = geometry.get(node.key)!;
    const sizing = {
      horizontal:
        node.key === singleRoot || node.item?.sizing.horizontal === 'fill'
          ? ('fixed' as const)
          : node.flex.sizing.horizontal,
      vertical:
        node.item?.sizing.vertical === 'fill'
          ? ('fixed' as const)
          : node.flex.sizing.vertical,
    };
    const canonical = canonicalizeFlexState({
      container: {
        ...node.flex,
        sizing,
        geometry: current,
        ...(node.key === singleRoot
          ? {
              bounds: {
                horizontal: {},
                vertical: node.flex.bounds?.vertical ?? {},
              },
            }
          : {}),
      },
      items: node.children.flatMap((key) => {
        const child = nodes.get(key);
        if (!child) return [];
        const item = child.item;
        return [
          {
            ...item,
            id: key,
            geometry: geometry.get(key)!,
            sizing: item?.sizing ?? {
              horizontal: 'fixed' as const,
              vertical: 'fixed' as const,
            },
            participation: item?.participation ?? ('flow' as const),
            ...(metrics.get(key)?.baselineOffset === undefined
              ? {}
              : { baselineOffset: metrics.get(key)!.baselineOffset }),
          },
        ];
      }),
      provenance: { surface: 'html-preview', revision: 'current' },
    });
    if (canonical.diagnostics.length) return;
    const resolved = resolveFlexLayout(canonical.state);
    if (resolved.diagnostics.length) return;
    set(node.key, {
      ...current,
      width: node.key === singleRoot ? viewportWidth : resolved.container.width,
      height: resolved.container.height,
    });
    for (const [key, box] of resolved.items)
      set(key, { ...geometry.get(key)!, ...box });
  };
  for (const node of model.nodes) {
    if (node.constrainsChildren) {
      const current = geometry.get(node.key)!;
      const children = node.children.flatMap((key) => {
        const child = nodes.get(key);
        return child && (!node.flex || child.item?.participation === 'absolute')
          ? [
              {
                id: key,
                transform: child.source,
                constraints: child.constraints,
              },
            ]
          : [];
      });
      const patches = resolveConstraints(node.source, current, children);
      for (const child of children) {
        const existing = geometry.get(child.id)!;
        // Resolve from source every pass: repeated layout and viewport changes cannot drift.
        const patch = patches.get(child.id) ?? {};
        set(child.id, {
          ...existing,
          x: child.transform.x,
          y: child.transform.y,
          width: child.transform.width,
          height: child.transform.height,
          ...patch,
        });
      }
    }
    measureText(node);
    solveFlex(node);
  }
  for (let index = model.nodes.length - 1; index >= 0; index--)
    solveFlex(model.nodes[index]!);
  return model.nodes.some((node) =>
    differs(previous.get(node.key)!, geometry.get(node.key)!),
  );
}
