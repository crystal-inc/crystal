import { uniformValue } from '@repo/shared';
import {
  createNode,
  hasComponent,
  setPlainTextOnYFragment,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  solidFill,
  type Effect,
  type EffectType,
  type LinearGradientPaint,
  type RGBA,
} from '@repo/paint';

/**
 * Pure scene builders for the canonical E2E fixture catalog. Each function
 * mutates a fresh scene capability and nothing else — NO time, randomness, network,
 * or platform branch — so a fixture rebuilds byte-for-byte from a reset
 * deterministic id generator. `fixtureCatalog.ts` assembles these into the
 * named `FIXTURE_CATALOG`; the E2E-only launcher and the determinism tests are
 * their only callers.
 *
 * Every node carries a UNIQUE, human accessible name (`node.name`, exposed by
 * the accessibility mirror) so a behavior spec can target it by accessible name
 * with no ambiguity.
 */

const RED = { r: 1, g: 0, b: 0, a: 1 } as const;
const BLUE = { r: 0.2, g: 0.4, b: 0.9, a: 1 } as const;
const GREEN = { r: 0.2, g: 0.7, b: 0.35, a: 1 } as const;
const AMBER = { r: 0.95, g: 0.7, b: 0.1, a: 1 } as const;
const SLATE = { r: 0.35, g: 0.4, b: 0.5, a: 1 } as const;

/**
 * A 1×1 opaque-red PNG as a data URI — a deterministic, offline raster source
 * for image fixtures. Inlined (never fetched) so a builder stays pure and the
 * scene renders an actual image without network access.
 */
const RED_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

/** Create a text node with a unique name and deterministic plain-text content. */
function makeText(name: string, transform: Partial<TransformComponent>, text: string): BaseNode {
  const node = createNode('text', { transform });
  // createNode('text') always attaches the text component; the guard narrows.
  if (hasComponent(node, 'text')) setPlainTextOnYFragment(node.components.text.doc, text);
  node.name = name;
  return node;
}

/** A straight-edged, closed triangle sub-path — the simplest renderable path. */
function trianglePath() {
  return {
    subPaths: [
      {
        closed: true,
        vertices: [
          {
            x: 0,
            y: 0,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight' as const,
          },
          {
            x: 100,
            y: 0,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight' as const,
          },
          {
            x: 30,
            y: 90,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight' as const,
          },
        ],
      },
    ],
    fillRule: 'nonzero' as const,
  };
}

function linearGradient(): LinearGradientPaint {
  return {
    type: 'linear-gradient',
    angle: 45,
    stops: [
      {
        id: 'fixture-gradient-start',
        position: 0,
        color: { r: 0.9, g: 0.2, b: 0.4, a: 1 },
      },
      {
        id: 'fixture-gradient-end',
        position: 1,
        color: { r: 0.2, g: 0.5, b: 0.95, a: 1 },
      },
    ],
  };
}

function shadowEffect(type: EffectType): Effect {
  return {
    type,
    visible: true,
    color: { r: 0, g: 0, b: 0, a: 0.4 },
    offset: { x: 6, y: 8 },
    radius: 12,
    spread: 0,
  };
}

function blurEffect(type: EffectType): Effect {
  return { type, visible: true, radius: 10 };
}

// ── Fixtures ────────────────────────────────────────────────────────────────

export function buildEmptyCanvas(_graph: SceneGraphLike): void {
  // Deliberately empty: the reset coordinator owns all non-scene cleanup.
}

/** `single-rectangle` — the original spike fixture, unchanged. */
export function buildSingleRectangle(graph: SceneGraphLike): void {
  const rectangle = createNode('rect', {
    transform: { x: 200, y: 200, width: 100, height: 100 },
    fills: { fills: [solidFill(RED)] },
  });
  rectangle.name = 'Movable rectangle';
  graph.addNode(rectangle, null);
}

/** `all-node-types` — one of every `NodeType`, each with a distinct name. */
export function buildAllNodeTypes(graph: SceneGraphLike): void {
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100 },
  });
  frame.name = 'All types frame';
  graph.addNode(frame, null);

  const group = createNode('group', {
    transform: { x: 140, y: 0, width: 100, height: 100 },
  });
  group.name = 'All types group';
  graph.addNode(group, null);
  const groupChild = createNode('rect', {
    transform: { x: 10, y: 10, width: 70, height: 70 },
    fills: { fills: [solidFill(SLATE)] },
  });
  groupChild.name = 'All types group child';
  graph.addNode(groupChild, group.id);

  const rect = createNode('rect', {
    transform: { x: 280, y: 0, width: 100, height: 100 },
    fills: { fills: [solidFill(BLUE)] },
  });
  rect.name = 'All types rectangle';
  graph.addNode(rect, null);

  const ellipse = createNode('ellipse', {
    transform: { x: 420, y: 0, width: 100, height: 100 },
    fills: { fills: [solidFill(GREEN)] },
  });
  ellipse.name = 'All types ellipse';
  graph.addNode(ellipse, null);

  const polygon = createNode('polygon', {
    transform: { x: 560, y: 0, width: 100, height: 100 },
    fills: { fills: [solidFill(AMBER)] },
  });
  polygon.name = 'All types polygon';
  graph.addNode(polygon, null);

  const star = createNode('star', {
    transform: { x: 700, y: 0, width: 100, height: 100 },
    fills: { fills: [solidFill(BLUE)] },
  });
  star.name = 'All types star';
  graph.addNode(star, null);

  const text = makeText('All types text', { x: 0, y: 140, width: 120, height: 40 }, 'Type sampler');
  graph.addNode(text, null);

  const line = createNode('line', {
    transform: { x: 140, y: 140, width: 100, height: 0 },
  });
  line.name = 'All types line';
  graph.addNode(line, null);

  const arrow = createNode('arrow', {
    transform: { x: 280, y: 140, width: 100, height: 0 },
  });
  arrow.name = 'All types arrow';
  graph.addNode(arrow, null);

  const image = createNode('image', {
    transform: { x: 420, y: 140, width: 100, height: 100 },
    image: { src: RED_PIXEL_PNG, fit: 'fill' },
  });
  image.name = 'All types image';
  graph.addNode(image, null);

  const path = createNode('path', {
    transform: { x: 0, y: 280, width: 100, height: 90 },
    path: trianglePath(),
    fills: { fills: [solidFill(AMBER)] },
  });
  path.name = 'All types path';
  graph.addNode(path, null);

  const slice = createNode('slice', {
    transform: { x: 140, y: 280, width: 100, height: 90 },
  });
  slice.name = 'All types slice';
  graph.addNode(slice, null);

  const section = createNode('section', {
    transform: { x: 280, y: 280, width: 200, height: 140 },
  });
  section.name = 'All types section';
  graph.addNode(section, null);
}

/**
 * `nested-rotated-clipped` — a rotated `clipContent` frame nesting a second
 * rotated clipping frame and a deep child, so parity tests exercise a
 * non-commuting grandparent → parent → child rotation chain.
 */
export function buildNestedRotatedClipped(graph: SceneGraphLike): void {
  const outer = createNode('frame', {
    transform: { x: 200, y: 160, width: 320, height: 240, rotation: 30 },
    children: { clipContent: true, layout: null },
  });
  outer.name = 'Rotated outer frame';
  graph.addNode(outer, null);

  const inner = createNode('frame', {
    transform: { x: 40, y: 40, width: 200, height: 160, rotation: 20 },
    children: { clipContent: true, layout: null },
    fills: { fills: [solidFill(BLUE)] },
  });
  inner.name = 'Rotated inner frame';
  graph.addNode(inner, outer.id);

  const child = createNode('rect', {
    transform: { x: 30, y: 30, width: 120, height: 90, rotation: 15 },
    fills: { fills: [solidFill(AMBER)] },
  });
  child.name = 'Deep child square';
  graph.addNode(child, inner.id);
}

/** `overlapping-shapes` — two overlapping named rects; the second paints on top. */
export function buildOverlappingShapes(graph: SceneGraphLike): void {
  const bottom = createNode('rect', {
    transform: { x: 150, y: 150, width: 180, height: 180 },
    fills: { fills: [solidFill(BLUE)] },
  });
  bottom.name = 'Bottom overlap rect';
  graph.addNode(bottom, null);

  const top = createNode('rect', {
    transform: { x: 240, y: 240, width: 180, height: 180 },
    fills: { fills: [solidFill(GREEN)] },
  });
  top.name = 'Top overlap rect';
  graph.addNode(top, null);
}

/** `text-editing` — a heading + body text node for edit-entry / multiline cases. */
export function buildTextEditing(graph: SceneGraphLike): void {
  const heading = makeText('Editable headline', { x: 200, y: 180, width: 360, height: 60 }, 'Edit this headline');
  graph.addNode(heading, null);

  const body = makeText(
    'Editable body copy',
    { x: 200, y: 260, width: 360, height: 120 },
    'Select across these words to test multiline selection',
  );
  graph.addNode(body, null);
}

/** `selection-and-handles` — two distinct selectable nodes for selection + handles. */
export function buildSelectionAndHandles(graph: SceneGraphLike): void {
  const primary = createNode('rect', {
    transform: { x: 220, y: 180, width: 220, height: 160 },
    fills: { fills: [solidFill(BLUE)] },
  });
  primary.name = 'Primary handle rect';
  graph.addNode(primary, null);

  const secondary = createNode('ellipse', {
    transform: { x: 480, y: 220, width: 140, height: 140 },
    fills: { fills: [solidFill(GREEN)] },
  });
  secondary.name = 'Secondary handle ellipse';
  graph.addNode(secondary, null);
}

/** `path-and-gradient-editing` — a vector path + a gradient-filled rect. */
export function buildPathAndGradientEditing(graph: SceneGraphLike): void {
  const path = createNode('path', {
    transform: { x: 200, y: 180, width: 160, height: 140 },
    path: trianglePath(),
    fills: { fills: [solidFill(AMBER)] },
  });
  path.name = 'Editable vector path';
  graph.addNode(path, null);

  const gradient = createNode('rect', {
    transform: { x: 420, y: 180, width: 200, height: 160 },
    fills: { fills: [{ paint: linearGradient(), opacity: 1, visible: true }] },
  });
  gradient.name = 'Gradient rectangle';
  graph.addNode(gradient, null);
}

/**
 * `components-and-instances` — a component set holding one variant, plus an
 * instance of it. Built from raw marker components (not the editor operation)
 * to stay pure and deterministic.
 */
export function buildComponentsAndInstances(graph: SceneGraphLike): void {
  const variant = createNode('frame', {
    transform: { x: 40, y: 40, width: 160, height: 80 },
    component: { isComponent: true },
    fills: { fills: [solidFill(BLUE)] },
  });
  variant.name = 'Button variant default';

  const set = createNode('frame', {
    transform: { x: 200, y: 160, width: 240, height: 160 },
    component: { isComponent: true },
    componentSet: { defaultVariantId: variant.id },
  });
  set.name = 'Button component set';
  graph.addNode(set, null);
  graph.addNode(variant, set.id);

  const instance = createNode('frame', {
    transform: { x: 520, y: 200, width: 160, height: 80 },
    instance: { mainComponentId: set.id, activeVariantId: variant.id },
  });
  instance.name = 'Button instance';
  graph.addNode(instance, null);
}

/**
 * `auto-layout-and-constraints` — a horizontal auto-layout frame with three
 * children, plus a fixed frame carrying a constrained child. Layout config is
 * declarative; the renderer's `AutoLayoutSystem` resolves child positions at
 * runtime (a builder never runs the solver).
 */
export function buildAutoLayoutAndConstraints(graph: SceneGraphLike): void {
  const layoutFrame = createNode('frame', {
    transform: { x: 200, y: 160, width: 340, height: 120 },
    children: {
      clipContent: false,
      layout: {
        mode: 'horizontal',
        primaryAxisAlign: 'min',
        crossAxisAlign: 'center',
        paddingTop: 20,
        paddingRight: 20,
        paddingBottom: 20,
        paddingLeft: 20,
        gap: 16,
        itemReverseZIndex: false,
        widthSizing: 'fixed',
        heightSizing: 'fixed',
      },
    },
  });
  layoutFrame.name = 'Auto layout frame';
  graph.addNode(layoutFrame, null);

  const items: readonly [string, RGBA][] = [
    ['Auto layout item one', BLUE],
    ['Auto layout item two', GREEN],
    ['Auto layout item three', AMBER],
  ];
  let itemX = 220;
  for (const [name, color] of items) {
    const item = createNode('rect', {
      transform: { x: itemX, y: 180, width: 80, height: 80 },
      fills: { fills: [solidFill(color)] },
    });
    item.name = name;
    graph.addNode(item, layoutFrame.id);
    itemX += 96;
  }

  const constraintFrame = createNode('frame', {
    transform: { x: 200, y: 320, width: 340, height: 160 },
    fills: { fills: [solidFill({ r: 0.95, g: 0.95, b: 0.97, a: 1 })] },
  });
  constraintFrame.name = 'Constraint frame';
  graph.addNode(constraintFrame, null);

  const pinned = createNode('rect', {
    transform: { x: 220, y: 340, width: 300, height: 40 },
    fills: { fills: [solidFill(SLATE)] },
    constraints: { horizontal: 'stretch', vertical: 'min' },
  });
  pinned.name = 'Constraint stretched child';
  graph.addNode(pinned, constraintFrame.id);
}

/**
 * `persistence-and-export` — a small scene carrying export settings, used by
 * reload / restart / reopen / export cases.
 */
export function buildPersistenceAndExport(graph: SceneGraphLike): void {
  const exportFrame = createNode('frame', {
    transform: { x: 200, y: 160, width: 200, height: 160 },
    exportSettings: { settings: [{ format: 'png', scale: 1, suffix: '' }] },
  });
  exportFrame.name = 'Exportable frame';
  graph.addNode(exportFrame, null);

  const framedChild = createNode('ellipse', {
    transform: { x: 230, y: 190, width: 100, height: 100 },
    fills: { fills: [solidFill(GREEN)] },
  });
  framedChild.name = 'Exportable frame child';
  graph.addNode(framedChild, exportFrame.id);

  const persisted = createNode('rect', {
    transform: { x: 440, y: 180, width: 160, height: 120 },
    fills: { fills: [solidFill(BLUE)] },
  });
  persisted.name = 'Persisted rectangle';
  graph.addNode(persisted, null);
}

/**
 * `renderer-canonical-effects` — one card per effect type plus a stroked shape,
 * a canonical target for the renderer visual-regression suite.
 */
export function buildRendererCanonicalEffects(graph: SceneGraphLike): void {
  const dropShadow = createNode('rect', {
    transform: { x: 160, y: 160, width: 140, height: 100 },
    fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 1 })] },
    effects: { effects: [shadowEffect('dropShadow')] },
  });
  dropShadow.name = 'Drop shadow card';
  graph.addNode(dropShadow, null);

  const innerShadow = createNode('rect', {
    transform: { x: 340, y: 160, width: 140, height: 100 },
    fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 1 })] },
    effects: { effects: [shadowEffect('innerShadow')] },
  });
  innerShadow.name = 'Inner shadow card';
  graph.addNode(innerShadow, null);

  const layerBlur = createNode('rect', {
    transform: { x: 160, y: 300, width: 140, height: 100 },
    fills: { fills: [solidFill(BLUE)] },
    effects: { effects: [blurEffect('blur')] },
  });
  layerBlur.name = 'Layer blur card';
  graph.addNode(layerBlur, null);

  const backgroundBlur = createNode('rect', {
    transform: { x: 340, y: 300, width: 140, height: 100 },
    fills: { fills: [solidFill({ r: 0.2, g: 0.5, b: 0.95, a: 0.4 })] },
    effects: { effects: [blurEffect('backgroundBlur')] },
  });
  backgroundBlur.name = 'Background blur card';
  graph.addNode(backgroundBlur, null);

  const stroked = createNode('rect', {
    transform: { x: 520, y: 220, width: 140, height: 140 },
    fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 1 })] },
    strokes: {
      strokes: [
        {
          paint: { type: 'solid', color: RED },
          weight: uniformValue(6),
          opacity: 1,
          position: 'outside',
          visible: true,
        },
      ],
    },
  });
  stroked.name = 'Stroked outline rect';
  graph.addNode(stroked, null);
}

/**
 * `renderer-canonical-text-images` — typography samples + an image node, a
 * canonical target for the text/image visual-regression suite.
 */
export function buildRendererCanonicalTextImages(graph: SceneGraphLike): void {
  const heading = makeText(
    'Typography heading sample',
    { x: 180, y: 160, width: 360, height: 60 },
    'The quick brown fox',
  );
  graph.addNode(heading, null);

  const body = makeText(
    'Typography body sample',
    { x: 180, y: 240, width: 360, height: 120 },
    'jumps over the lazy dog 0123456789',
  );
  graph.addNode(body, null);

  const image = createNode('image', {
    transform: { x: 180, y: 380, width: 160, height: 160 },
    image: { src: RED_PIXEL_PNG, fit: 'fill' },
  });
  image.name = 'Canonical sample image';
  graph.addNode(image, null);
}
