import {
  createNode,
  createInstanceNode,
  buildTextDocFragment,
  type BaseNode,
  type CreateNodeInit,
  type NodeType,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  variantAxisId,
  setInstancePropertyOverride,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import { solidFill, type Fill } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { modernBoardPosition } from './catalog';

const TITLE_LAYER = componentLayerId('modern-title');
const DENSITY_AXIS = variantAxisId('modern-density');
const WHITE = { r: 1, g: 1, b: 1, a: 1 };
const INK = { r: 0.16, g: 0.22, b: 0.33, a: 1 };
const ACCENT = { r: 0.2, g: 0.4, b: 0.8, a: 1 };
const LAYOUT: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  direction: 'vertical',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  padding: { top: 12, right: 12, bottom: 12, left: 12 },
};
const FLOW_CHILD: FlexItemLayout = {
  ...DEFAULT_FLEX_ITEM_LAYOUT,
  sizing: { horizontal: 'fill', vertical: 'fixed' },
};

function node(
  type: NodeType,
  id: string,
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  init: Omit<CreateNodeInit, 'transform'> = {},
): BaseNode {
  return {
    ...createNode(type, {
      ...init,
      transform: { x, y, width, height, rotation: 0 },
    }),
    id,
    name,
  };
}

function text(
  id: string,
  label: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fontSize = 16,
): BaseNode {
  const result = node('text', id, label, x, y, width, height, {
    fills: { fills: [solidFill(INK)] },
  });
  if (!result.components.text)
    throw new Error('Text factory omitted its text component');
  result.components.text = {
    ...result.components.text,
    autoResize: 'fixed',
    doc: buildTextDocFragment([
      {
        runs: [
          {
            text: label,
            marks: [
              { type: 'fontFamily', attrs: { value: 'Inter', tokenRef: null } },
              { type: 'fontSize', attrs: { value: fontSize, tokenRef: null } },
              { type: 'fontWeight', attrs: { value: 400, tokenRef: null } },
            ],
          },
        ],
      },
    ]),
  };
  return result;
}

function instance(
  id: string,
  setIndex: number,
  compact: boolean,
  x: number,
  y: number,
  width: number,
  height: number,
): BaseNode {
  const result = createInstanceNode({
    componentSetId: `modern-set-${setIndex}`,
    variantId: `modern-set-${setIndex}-${compact ? 'compact' : 'default'}`,
    transform: { x, y, width, height, rotation: 0 },
  });
  return {
    ...result,
    id,
    name: `Instance ${setIndex} · ${compact ? 'Compact' : 'Default'}`,
  };
}

/** 10 sets × (set + 2 × [variant + title + icon + nested badge] + label) = 100. */
export function addModernLibrary(graph: SceneGraph): void {
  for (let setIndex = 0; setIndex < 10; setIndex++) {
    const setId = `modern-set-${setIndex}`;
    graph.addNode(
      node(
        'frame',
        setId,
        setIndex === 0 ? 'Badge component' : `Control component ${setIndex}`,
        setIndex * 600,
        -800,
        560,
        260,
        {
          componentSet: {
            defaultVariantId: `${setId}-default`,
            variantAxes: [
              {
                id: DENSITY_AXIS,
                name: 'Density',
                values: ['Default', 'Compact'],
                defaultValue: 'Default',
              },
            ],
          },
          children: { clipContent: false },
        },
      ),
    );
    graph.addNode(
      text(
        `${setId}-label`,
        `Component ${setIndex} · edit the master`,
        setIndex * 600,
        -850,
        550,
        35,
        24,
      ),
    );
    for (const [variantIndex, density] of ['default', 'compact'].entries()) {
      const id = `${setId}-${density}`;
      graph.addNode(
        node(
          'frame',
          id,
          density === 'default' ? 'Default' : 'Compact',
          20 + variantIndex * 270,
          30,
          240,
          density === 'default' ? 100 : 80,
          {
            componentVariant: {
              coordinates: {
                [DENSITY_AXIS]: density === 'default' ? 'Default' : 'Compact',
              },
            },
            children: { clipContent: false },
            fills: { fills: [solidFill(WHITE)] },
            cornerRadius: { cornerRadius: uniformValue(8) },
          },
        ),
        setId,
      );
      const caption = text(`${id}-title`, `Label ${setIndex}`, 12, 8, 140, 28);
      caption.components.componentLayer = { id: TITLE_LAYER };
      graph.addNode(caption, id);
      graph.addNode(
        node('ellipse', `${id}-icon`, 'Icon', 12, 45, 24, 24, {
          componentLayer: { id: componentLayerId('modern-icon') },
          fills: { fills: [solidFill(ACCENT)] },
        }),
        id,
      );
      // Set zero terminates the nested-instance chain. Other sets reference it.
      const badge =
        setIndex === 0
          ? node('rect', `${id}-badge`, 'Badge marker', 180, 12, 40, 22, {
              fills: { fills: [solidFill(ACCENT)] },
            })
          : instance(`${id}-badge`, 0, false, 160, 45, 65, 28);
      badge.components.componentLayer = {
        id: componentLayerId('modern-badge'),
      };
      graph.addNode(badge, id);
    }
  }
}

/** Each board has a heading and 14 cards of seven authored nodes: 100 total. */
export function addModernBoard(
  graph: SceneGraph,
  index: number,
  imageIds: readonly string[],
): void {
  const boardId = `modern-board-${index}`;
  const pos = modernBoardPosition(index);
  graph.addNode(
    node(
      'frame',
      boardId,
      `Board ${index + 1} · 100 nodes`,
      pos.x,
      pos.y,
      1300,
      1800,
      {
        children: { clipContent: true },
        fills: { fills: [solidFill({ r: 0.91, g: 0.93, b: 0.96, a: 1 })] },
      },
    ),
  );
  graph.addNode(
    text(
      `${boardId}-heading`,
      `Board ${index + 1} / Components · tokens · layout`,
      24,
      16,
      1200,
      40,
      28,
    ),
    boardId,
  );
  for (let cardIndex = 0; cardIndex < 14; cardIndex++) {
    const id = `${boardId}-card-${cardIndex}`;
    const fill: Fill = { ...solidFill(WHITE), referenceId: 'modern-surface' };
    graph.addNode(
      node(
        'frame',
        id,
        `Card ${cardIndex + 1} · bound width / surface / gap`,
        24 + (cardIndex % 4) * 320,
        80 + Math.floor(cardIndex / 4) * 420,
        260,
        360,
        {
          children: {
            clipContent: cardIndex % 2 === 0,
            flexLayout: { ...LAYOUT },
          },
          fills: { fills: [fill] },
          cornerRadius: { cornerRadius: uniformValue(12) },
          effects: {
            effects: [
              {
                referenceId: 'modern-shadow',
                type: 'dropShadow',
                visible: true,
                radius: 8,
                spread: 0,
                offset: { x: 0, y: 4 },
                color: { r: 0, g: 0, b: 0, a: 0.14 },
                blendMode: 'normal',
              },
            ],
          },
          valueSources: {
            sources: {
              'transform:width': { source: '{card.width}' },
              'fill:modern-surface:paint': { source: '{surface.card}' },
              'layout:gap': { source: '{space.card}' },
              'effect:modern-shadow:radius': { source: '{shadow.blur}' },
            },
          },
        },
      ),
      boardId,
    );
    const title = text(
      `${id}-title`,
      `Card ${index * 14 + cardIndex + 1}`,
      12,
      12,
      236,
      24,
      18,
    );
    const body = text(
      `${id}-body`,
      'Editable text wraps inside auto-layout. Shared tokens drive this card.',
      12,
      46,
      236,
      44,
      14,
    );
    const picture = node(
      'image',
      `${id}-image`,
      'Registered image',
      12,
      100,
      236,
      96,
      {
        image: {
          src: imageIds[(index * 14 + cardIndex) % imageIds.length]!,
          fit: 'cover',
        },
      },
    );
    const gradient = node(
      'rect',
      `${id}-gradient`,
      'Gradient + stroke',
      12,
      206,
      236,
      24,
      {
        fills: {
          fills: [
            {
              paint: {
                type: 'linear-gradient',
                angle: (cardIndex % 4) * 45,
                stops: [
                  { id: `${id}-stop-a`, position: 0, color: ACCENT },
                  {
                    id: `${id}-stop-b`,
                    position: 1,
                    color: { r: 0.6, g: 0.3, b: 0.8, a: 1 },
                  },
                ],
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: INK },
              weight: uniformValue(1),
              opacity: 1,
              visible: true,
              position: 'inside',
            },
          ],
        },
      },
    );
    const control = instance(
      `${id}-instance`,
      cardIndex % 10,
      cardIndex % 3 === 0,
      12,
      240,
      236,
      48,
    );
    if (cardIndex >= 10) {
      control.components.instanceOverrides = {
        properties: setInstancePropertyOverride([], {
          layerPath: [TITLE_LAYER],
          property: {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          value: { kind: 'value', value: 0.6 },
        }),
      };
    }
    const vector = node(
      'path',
      `${id}-vector`,
      'Vector path',
      12,
      298,
      236,
      30,
      {
        fills: { fills: [solidFill(ACCENT)] },
        path: {
          fillRule: 'nonzero',
          subPaths: [
            {
              closed: true,
              vertices: [
                [0, 30],
                [48, 4],
                [112, 22],
                [178, 0],
                [236, 30],
              ].map(([x, y]) => ({
                x: x!,
                y: y!,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight' as const,
              })),
            },
          ],
        },
      },
    );
    for (const child of [title, body, picture, gradient, control, vector]) {
      child.components.layoutChild = { ...FLOW_CHILD };
      graph.addNode(child, id);
    }
  }
}
