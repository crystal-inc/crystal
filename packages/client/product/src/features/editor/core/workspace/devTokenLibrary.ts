import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

/**
 * Dev-only Token library for working ON the Token feature by hand.
 *
 * NOT a product feature — wired to `window.__seedTokens()` only under
 * `import.meta.env.DEV`, the same way {@link seedManyNodes} is wired to
 * `window.__seed`. It is the sibling of that harness and its opposite in
 * purpose: `__seed` exists to make the renderer WORK HARD, this exists to make
 * the Token panel INTERESTING, so a person can open the app and immediately be
 * looking at a library instead of spending twenty minutes authoring one.
 *
 * WHAT IT IS SHAPED LIKE, and why it matters that it is shaped like anything:
 * a real design system, in the three layers every real one has — raw
 * `Primitives` nobody applies directly, `Semantic` names that reference them,
 * and `Components` that reference the semantic names. A flat pile of tokens
 * would seed the same COUNT and exercise none of the questions the feature is
 * actually about: what a reference chain resolves to, what a Set marked
 * `Reference` contributes, what switching a Theme changes.
 *
 * WHAT IT COVERS, deliberately and exhaustively:
 *  - all eighteen types — the fifteen atomic ones and the three composites;
 *  - every value form — literal, reference, arithmetic, and a colour modifier;
 *  - every unit the resolver narrows — `px`, `rem`, `%`, and unitless;
 *  - a composite written as PARTS and one written as a whole-token REFERENCE;
 *  - a multi-part shadow, which is a different shape from a single one;
 *  - all three Set statuses — enabled, reference-only, disabled;
 *  - a Theme Group with two Themes that swap which Set answers a path, so
 *    switching Theme repaints without anything being re-applied.
 *
 * Paths are the ones a designer would recognise, because a token called
 * `color.token.1` teaches nobody anything about the panel that shows it.
 */
import {
  canAcceptChildInGraph,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { RGBA } from '@repo/paint';
import { parseTokenId } from '@repo/engine/tokens';
import type {
  TokenSetStatus,
  TokenType,
  TokenValue,
} from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from './workspaceActions';

/** One Token as this module states it: where it lives, what it is, what it says. */
interface LibraryToken {
  readonly path: string;
  readonly type: TokenType;
  readonly value: TokenValue;
}

interface LibrarySet {
  readonly key: string;
  readonly name: string;
  readonly status: TokenSetStatus;
  readonly tokens: readonly LibraryToken[];
}

function addLibraryChild(
  graph: SceneGraphLike,
  parent: BaseNode,
  child: BaseNode,
): void {
  if (!canAcceptChildInGraph(graph, parent, child)) {
    throw new Error(
      `Dev Token library cannot place ${child.name} inside ${parent.name}`,
    );
  }
  graph.addNode(child, parent.id);
}

/** A literal, a reference or an expression — the source string is all three. */
function atomic(
  path: string,
  type: Exclude<TokenType, 'typography' | 'shadow' | 'stroke'>,
  source: string,
): LibraryToken {
  return { path, type, value: { type, source } as TokenValue };
}

// ── Primitives: the raw scales, referenced by everything and applied by nothing ──

const PRIMITIVES: readonly LibraryToken[] = [
  // A colour ramp, the shape every design system starts from.
  atomic('color.slate.50', 'color', '#f8fafc'),
  atomic('color.slate.200', 'color', '#e2e8f0'),
  atomic('color.slate.500', 'color', '#64748b'),
  atomic('color.slate.900', 'color', '#0f172a'),
  atomic('color.brand.300', 'color', '#93c5fd'),
  atomic('color.brand.500', 'color', '#3b82f6'),
  atomic('color.brand.700', 'color', '#1d4ed8'),
  atomic('color.danger.500', 'color', '#ef4444'),
  atomic('color.success.500', 'color', '#22c55e'),

  // Spacing on a 4px grid, stated in px.
  atomic('space.0', 'spacing', '0'),
  atomic('space.1', 'spacing', '4px'),
  atomic('space.2', 'spacing', '8px'),
  atomic('space.3', 'spacing', '12px'),
  atomic('space.4', 'spacing', '16px'),
  atomic('space.6', 'spacing', '24px'),
  atomic('space.8', 'spacing', '32px'),

  atomic('radius.none', 'borderRadius', '0'),
  atomic('radius.sm', 'borderRadius', '4px'),
  atomic('radius.md', 'borderRadius', '8px'),
  atomic('radius.lg', 'borderRadius', '16px'),
  atomic('radius.full', 'borderRadius', '9999px'),

  atomic('stroke.hairline', 'strokeWidth', '1px'),
  atomic('stroke.regular', 'strokeWidth', '2px'),
  atomic('stroke.thick', 'strokeWidth', '4px'),

  // `rem` here on purpose: the resolver narrows it against the document's base
  // font size, so the panel and the canvas disagreeing about one of these is a
  // real bug this library can show.
  atomic('font.size.sm', 'fontSize', '0.875rem'),
  atomic('font.size.md', 'fontSize', '1rem'),
  atomic('font.size.lg', 'fontSize', '1.5rem'),
  atomic('font.size.xl', 'fontSize', '2rem'),

  atomic('font.family.sans', 'fontFamily', 'Inter'),
  atomic('font.family.serif', 'fontFamily', 'Georgia'),
  atomic('font.weight.regular', 'fontWeight', '400'),
  atomic('font.weight.medium', 'fontWeight', '500'),
  atomic('font.weight.bold', 'fontWeight', '700'),

  // A percentage and a plain number, the two remaining narrowing paths.
  atomic('font.tracking.tight', 'letterSpacing', '-2%'),
  atomic('font.tracking.normal', 'letterSpacing', '0'),
  atomic('font.tracking.loose', 'letterSpacing', '5%'),

  atomic('size.control.sm', 'sizing', '24px'),
  atomic('size.control.md', 'sizing', '32px'),
  atomic('size.control.lg', 'sizing', '40px'),

  atomic('opacity.muted', 'opacity', '0.6'),
  atomic('opacity.disabled', 'opacity', '0.38'),
  atomic('opacity.full', 'opacity', '1'),

  atomic('number.ratio.golden', 'number', '1.618'),
  atomic('number.grid', 'number', '8'),

  atomic('boolean.true', 'boolean', 'true'),
  atomic('boolean.false', 'boolean', 'false'),

  // `dimension` is the generic length, distinct from the named scales above it
  // — the type a designer reaches for when what they mean is neither spacing
  // nor sizing. One per unit, because the unit is the interesting half.
  atomic('dimension.hairline', 'dimension', '1px'),
  atomic('dimension.gutter', 'dimension', '1.5rem'),
  atomic('dimension.half', 'dimension', '50%'),
];

// ── Semantic: what the primitives MEAN, which is what a designer applies ──

const SEMANTIC: readonly LibraryToken[] = [
  atomic('surface.page', 'color', '{color.slate.50}'),
  atomic('surface.raised', 'color', '#ffffff'),
  atomic('surface.sunken', 'color', '{color.slate.200}'),
  atomic('text.default', 'color', '{color.slate.900}'),
  atomic('text.muted', 'color', '{color.slate.500}'),
  atomic('text.onBrand', 'color', '#ffffff'),
  atomic('action.primary', 'color', '{color.brand.500}'),
  atomic('action.primaryHover', 'color', '{color.brand.700}'),
  atomic('border.subtle', 'color', '{color.slate.200}'),
  atomic('feedback.danger', 'color', '{color.danger.500}'),
  atomic('feedback.success', 'color', '{color.success.500}'),

  // The one colour that is a MODIFIER rather than a plain reference: the same
  // brand hue, lightened. Its swatch and its resolved value are the pair worth
  // watching whenever the modifier pipeline is touched.
  {
    path: 'action.primarySubtle',
    type: 'color',
    value: {
      type: 'color',
      source: '{color.brand.500}',
      modifier: { type: 'lighten', value: '0.35', space: 'srgb' },
    },
  },

  atomic('space.inline.sm', 'spacing', '{space.2}'),
  atomic('space.inline.md', 'spacing', '{space.4}'),
  atomic('space.stack.md', 'spacing', '{space.6}'),
  // Arithmetic, so the library holds an expression as well as a reference.
  atomic('space.section', 'spacing', '{space.8} * 2'),

  atomic('radius.control', 'borderRadius', '{radius.md}'),
  atomic('radius.surface', 'borderRadius', '{radius.lg}'),
  atomic('radius.pill', 'borderRadius', '{radius.full}'),

  atomic('border.width.default', 'strokeWidth', '{stroke.hairline}'),
  atomic('border.width.emphasis', 'strokeWidth', '{stroke.regular}'),

  atomic('text.size.body', 'fontSize', '{font.size.md}'),
  atomic('text.size.heading', 'fontSize', '{font.size.xl}'),
  atomic('text.family.ui', 'fontFamily', '{font.family.sans}'),
  atomic('text.family.editorial', 'fontFamily', '{font.family.serif}'),
  atomic('text.weight.body', 'fontWeight', '{font.weight.regular}'),
  atomic('text.weight.heading', 'fontWeight', '{font.weight.bold}'),
  atomic('text.tracking.heading', 'letterSpacing', '{font.tracking.tight}'),

  // The two enum types, which have no numeric form at all.
  atomic('text.case.none', 'textCase', 'none'),
  atomic('text.case.overline', 'textCase', 'upper'),
  atomic('text.decoration.none', 'textDecoration', 'none'),
  atomic('text.decoration.link', 'textDecoration', 'underline'),

  atomic('control.height.default', 'sizing', '{size.control.md}'),
  atomic('control.height.large', 'sizing', '{size.control.lg}'),
  atomic('layout.gutter', 'dimension', '{dimension.gutter}'),
  atomic('layout.divider', 'dimension', '{dimension.hairline}'),
  atomic('state.opacity.disabled', 'opacity', '{opacity.disabled}'),
  atomic('state.opacity.muted', 'opacity', '{opacity.muted}'),
  atomic('state.visible', 'boolean', '{boolean.true}'),
];

// ── Components: the three composites plus what a component actually asks for ──

const COMPONENTS: readonly LibraryToken[] = [
  atomic('button.padding.x', 'spacing', '{space.inline.md}'),
  atomic('button.padding.y', 'spacing', '{space.inline.sm}'),
  atomic('button.radius', 'borderRadius', '{radius.control}'),
  atomic('button.background', 'color', '{action.primary}'),
  atomic('button.label', 'color', '{text.onBrand}'),
  atomic('card.padding', 'spacing', '{space.stack.md}'),
  atomic('card.radius', 'borderRadius', '{radius.surface}'),
  atomic('card.background', 'color', '{surface.raised}'),
  atomic('input.height', 'sizing', '{control.height.default}'),

  // A composite written as PARTS, every part a reference — the ordinary case.
  {
    path: 'typography.heading',
    type: 'typography',
    value: {
      type: 'typography',
      parts: {
        fontFamily: '{text.family.ui}',
        fontSize: '{text.size.heading}',
        fontWeight: '{text.weight.heading}',
        lineHeight: '120%',
        letterSpacing: '{text.tracking.heading}',
        paragraphSpacing: '16px',
        paragraphIndent: '0',
        textCase: 'none',
        textDecoration: 'none',
      },
    },
  },
  {
    path: 'typography.body',
    type: 'typography',
    value: {
      type: 'typography',
      parts: {
        fontFamily: '{text.family.ui}',
        fontSize: '{text.size.body}',
        fontWeight: '{text.weight.body}',
        lineHeight: '150%',
        letterSpacing: '0',
        paragraphSpacing: '12px',
        paragraphIndent: '0',
        textCase: 'none',
        textDecoration: 'none',
      },
    },
  },
  // The same composite as a WHOLE-TOKEN REFERENCE, which is a different value
  // shape (`source`, not `parts`) and resolves down a different path.
  {
    path: 'typography.bodyAlias',
    type: 'typography',
    value: { type: 'typography', source: '{typography.body}' },
  },

  // A single shadow, and below it a stack of two — a shadow value is allowed to
  // be one part or a list, and the list is the shape that gets forgotten.
  {
    path: 'shadow.card',
    type: 'shadow',
    value: {
      type: 'shadow',
      parts: {
        type: 'dropShadow',
        color: '#0f172a26',
        x: '0',
        y: '2px',
        blur: '8px',
        spread: '0',
      },
    },
  },
  {
    path: 'shadow.raised',
    type: 'shadow',
    value: {
      type: 'shadow',
      parts: [
        {
          type: 'dropShadow',
          color: '#0f172a1f',
          x: '0',
          y: '1px',
          blur: '2px',
          spread: '0',
        },
        {
          type: 'dropShadow',
          color: '#0f172a29',
          x: '0',
          y: '12px',
          blur: '24px',
          spread: '-6px',
        },
      ],
    },
  },
  {
    path: 'shadow.inset',
    type: 'shadow',
    value: {
      type: 'shadow',
      parts: {
        type: 'innerShadow',
        color: '#0f172a33',
        x: '0',
        y: '1px',
        blur: '2px',
        spread: '0',
      },
    },
  },

  {
    path: 'border.default',
    type: 'stroke',
    value: {
      type: 'stroke',
      parts: {
        color: '{border.subtle}',
        width: '{border.width.default}',
        style: 'solid',
      },
    },
  },
  {
    path: 'border.focus',
    type: 'stroke',
    value: {
      type: 'stroke',
      parts: {
        color: '{action.primary}',
        width: '{border.width.emphasis}',
        style: 'solid',
      },
    },
  },
  {
    path: 'border.dashed',
    type: 'stroke',
    value: {
      type: 'stroke',
      parts: {
        color: '{text.muted}',
        width: '{border.width.default}',
        style: 'dashed',
      },
    },
  },
];

/**
 * The dark half of the Theme, holding the SAME semantic paths as `Semantic`.
 *
 * Shadowing paths on purpose: that is the entire mechanism a Theme uses. It is
 * disabled at rest, so with no Theme active nothing here answers anything, and
 * the library resolves exactly as if this Set were absent.
 */
const SEMANTIC_DARK: readonly LibraryToken[] = [
  atomic('surface.page', 'color', '{color.slate.900}'),
  atomic('surface.raised', 'color', '#1e293b'),
  atomic('surface.sunken', 'color', '#020617'),
  atomic('text.default', 'color', '{color.slate.50}'),
  atomic('text.muted', 'color', '{color.slate.200}'),
  atomic('text.onBrand', 'color', '{color.slate.900}'),
  atomic('action.primary', 'color', '{color.brand.300}'),
  atomic('action.primaryHover', 'color', '{color.brand.500}'),
  atomic('border.subtle', 'color', '#334155'),
];

const SETS: readonly LibrarySet[] = [
  {
    key: 'primitives',
    name: 'Primitives',
    // Reference-only is the status this layer has in every real system: it
    // resolves for everything above it and is not offered for direct apply.
    status: 'reference-only',
    tokens: PRIMITIVES,
  },
  { key: 'semantic', name: 'Semantic', status: 'enabled', tokens: SEMANTIC },
  {
    key: 'components',
    name: 'Components',
    status: 'enabled',
    tokens: COMPONENTS,
  },
  {
    key: 'semantic-dark',
    name: 'Semantic Dark',
    status: 'disabled',
    tokens: SEMANTIC_DARK,
  },
  {
    key: 'retired',
    name: 'Retired',
    status: 'disabled',
    // One token, so the disabled state has something in it to look at.
    tokens: [atomic('legacy.accent', 'color', '#ff00ff')],
  },
];

const THEME_GROUP_NAME = 'Mode';
const LIGHT_THEME_NAME = 'Light';
const DARK_THEME_NAME = 'Dark';

/** Set statuses per Theme, by the set keys above. */
const THEME_STATUSES: Readonly<
  Record<string, Readonly<Record<string, TokenSetStatus>>>
> = {
  [LIGHT_THEME_NAME]: {
    primitives: 'reference-only',
    semantic: 'enabled',
    components: 'enabled',
    'semantic-dark': 'disabled',
    retired: 'disabled',
  },
  [DARK_THEME_NAME]: {
    primitives: 'reference-only',
    semantic: 'disabled',
    components: 'enabled',
    'semantic-dark': 'enabled',
    retired: 'disabled',
  },
};

/** A stable, readable id, so a re-seed replaces rather than duplicates. */
function setId(key: string): string {
  return `dev-tokens-set-${key}`;
}

function tokenIdFor(setKey: string, path: string): string {
  return `dev-token-${setKey}-${path.replaceAll('.', '-')}`;
}

// ── The scene: something to apply the library TO ───────────────────────────

/**
 * Subjects laid out in a row of bands, because a Token is only half of what is
 * being worked on — the other half is the layer it lands on, and the layers
 * differ in what they will even accept. A rectangle takes a fill and a corner
 * radius; a frame takes those plus children; a frame with auto-layout is the
 * only thing with a GAP for a spacing Token to bind to; text is the only thing
 * with a family, a weight or a case. A canvas of plain squares would leave two
 * thirds of the library with nowhere to go.
 *
 * Sections hold some of it because nesting is its own thing to click through,
 * and because a Token applied to a section's child is the case where "which
 * layer did that actually land on" stops being obvious.
 */
const SWATCH = 120;
const GAP = 40;
const BAND = 220;

function fill(hex: RGBA) {
  return {
    fills: {
      fills: [
        {
          paint: { type: 'solid' as const, color: hex },
          opacity: 1,
          visible: true,
        },
      ],
    },
  };
}

const PALETTE: readonly RGBA[] = [
  { r: 0.23, g: 0.51, b: 0.96, a: 1 },
  { r: 0.13, g: 0.77, b: 0.37, a: 1 },
  { r: 0.98, g: 0.75, b: 0.14, a: 1 },
  { r: 0.94, g: 0.27, b: 0.27, a: 1 },
];

function seedPlaygroundScene(graph: SceneGraphLike): void {
  graph.batchUpdate(() => {
    for (const rootId of graph.getRootIds()) graph.removeNode(rootId);

    // Band 1 — four plain squares, the simplest thing to click and the one
    // every colour, radius and stroke Token can land on.
    for (const [index, color] of PALETTE.entries()) {
      graph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: index * (SWATCH + GAP),
              y: 0,
              width: SWATCH,
              height: SWATCH,
              rotation: 0,
            },
            ...fill({ ...color }),
          }),
          name: `Swatch ${index + 1}`,
        },
        null,
      );
    }

    // Band 2 — a plain frame, and a frame WITH A CHILD, so the difference
    // between applying to a container and applying to what it holds is one
    // click apart.
    const plainFrame = createNode('frame', {
      transform: { x: 0, y: BAND, width: 200, height: 140, rotation: 0 },
      children: { clipContent: true },
      ...fill({ r: 0.95, g: 0.96, b: 0.98, a: 1 }),
    });
    graph.addNode({ ...plainFrame, name: 'Empty Frame' }, null);

    const parentFrame = createNode('frame', {
      transform: { x: 240, y: BAND, width: 220, height: 140, rotation: 0 },
      children: { clipContent: true },
      ...fill({ r: 1, g: 1, b: 1, a: 1 }),
    });
    graph.addNode({ ...parentFrame, name: 'Frame with a child' }, null);
    addLibraryChild(graph, parentFrame, {
      ...createNode('rect', {
        transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
        ...fill({ r: 0.23, g: 0.51, b: 0.96, a: 1 }),
      }),
      name: 'Child',
    });

    // Band 3 — the only layer in the scene with a GAP. Without it every
    // spacing Token in the library is unbindable.
    const autoFrame = createNode('frame', {
      transform: { x: 500, y: BAND, width: 260, height: 140, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          distribution: { mode: 'packed', gap: 20 },
          padding: { top: 20, right: 20, bottom: 20, left: 20 },
        },
      },
      ...fill({ r: 0.98, g: 0.98, b: 0.99, a: 1 }),
    });
    graph.addNode({ ...autoFrame, name: 'Auto Frame' }, null);
    for (const index of [0, 1, 2]) {
      addLibraryChild(graph, autoFrame, {
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 60, height: 100, rotation: 0 },
          ...fill({ r: 0.8, g: 0.84, b: 0.9, a: 1 }),
        }),
        name: `Item ${String.fromCharCode(65 + index)}`,
      });
    }

    // Band 4 — a section, with a frame and a square inside it, so there is a
    // nesting level above `frame` to click through.
    const section = createNode('section', {
      transform: { x: 0, y: BAND * 2, width: 520, height: 220, rotation: 0 },
    });
    graph.addNode({ ...section, name: 'Section' }, null);
    const sectionFrame = createNode('frame', {
      transform: { x: 20, y: 40, width: 200, height: 140, rotation: 0 },
      children: { clipContent: true },
      ...fill({ r: 1, g: 1, b: 1, a: 1 }),
    });
    addLibraryChild(graph, section, {
      ...sectionFrame,
      name: 'Framed in section',
    });
    addLibraryChild(graph, sectionFrame, {
      ...createNode('rect', {
        transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
        ...fill({ r: 0.13, g: 0.77, b: 0.37, a: 1 }),
      }),
      name: 'Nested square',
    });
    addLibraryChild(graph, section, {
      ...createNode('rect', {
        transform: { x: 260, y: 40, width: 140, height: 140, rotation: 0 },
        ...fill({ r: 0.98, g: 0.75, b: 0.14, a: 1 }),
      }),
      name: 'Loose in section',
    });

    // Band 5 — text, the only layer the typography half of the library can
    // reach at all.
    for (const [index, name] of ['Heading', 'Body copy'].entries()) {
      graph.addNode(
        {
          ...createNode('text', {
            transform: {
              x: index * 260,
              y: BAND * 3,
              width: 220,
              height: 60,
              rotation: 0,
            },
          }),
          name,
        },
        null,
      );
    }
  });
}

export interface SeedTokenLibraryReport {
  readonly sets: number;
  readonly tokens: number;
  readonly themes: number;
  readonly nodes: number;
}

/**
 * Write the library into `doc`, replacing any previous seeding of it.
 *
 * One workspace action, so the whole library is ONE undo step: a person who
 * seeded it into the wrong document presses Cmd+Z once and it is gone, rather
 * than a hundred times. Existing Sets that are not this library's are left
 * exactly where they are — this seeds ALONGSIDE whatever is already there,
 * because the common case is wanting a vocabulary while keeping the document.
 */
export async function seedTokenLibrary(
  doc: WorkspaceDoc,
  options: Readonly<{ scene?: SceneGraphLike | null }> = {},
): Promise<SeedTokenLibraryReport> {
  return runWorkspaceAction(doc, 'Seed the Token playground', (mutation) => {
    const store = mutation.tokens();

    // Re-seeding is replacement, not accumulation. Groups go before Themes so
    // no active-Theme entry is left pointing at a Theme about to disappear.
    for (const group of store.getTokenThemeGroups().values()) {
      if (group.name === THEME_GROUP_NAME)
        store.removeTokenThemeGroup(group.id);
    }
    for (const theme of store.getTokenThemes().values()) {
      if (theme.name === LIGHT_THEME_NAME || theme.name === DARK_THEME_NAME) {
        store.removeTokenTheme(theme.id);
      }
    }
    for (const set of SETS) {
      if (store.getSet(setId(set.key))) store.removeSet(setId(set.key));
    }

    let tokens = 0;
    for (const set of SETS) {
      const id = setId(set.key);
      const created = store.addSet(
        { id, name: set.name, tokens: {} },
        { status: set.status },
      );
      if (!created.ok) {
        throw new Error(
          `Could not create the dev Token set ${JSON.stringify(set.name)}: ${created.reason}`,
        );
      }
      for (const token of set.tokens) {
        const tokenId = parseTokenId(tokenIdFor(set.key, token.path));
        const written = store.setToken(id, tokenId, {
          id: tokenId,
          setId: id,
          path: token.path,
          name: token.path,
          type: token.type,
          value: token.value,
        });
        if (!written.ok) {
          throw new Error(
            `Could not write the dev Token ${JSON.stringify(token.path)}: ${written.reason}`,
          );
        }
        tokens += 1;
      }
    }

    const groupId = 'dev-tokens-theme-group-mode';
    const themeIds = [LIGHT_THEME_NAME, DARK_THEME_NAME].map(
      (name) => `dev-tokens-theme-${name.toLowerCase()}`,
    );
    const group = store.addTokenThemeGroup({
      id: groupId,
      name: THEME_GROUP_NAME,
      themeIds,
    });
    if (!group.ok) {
      throw new Error(`Could not create the dev Theme Group: ${group.reason}`);
    }
    for (const [index, name] of [LIGHT_THEME_NAME, DARK_THEME_NAME].entries()) {
      const statuses = THEME_STATUSES[name] ?? {};
      const theme = store.addTokenTheme({
        id: themeIds[index] ?? '',
        name,
        groupId,
        sets: SETS.map((set) => ({
          setId: setId(set.key),
          status: statuses[set.key] ?? 'disabled',
        })),
      });
      if (!theme.ok) {
        throw new Error(
          `Could not create the dev Theme ${JSON.stringify(name)}: ${theme.reason}`,
        );
      }
    }
    store.setActiveTokenTheme(groupId, themeIds[0] ?? '');

    // The scene is optional so the library can be seeded into a document that
    // already holds work worth keeping — this REPLACES the page's roots, and
    // silently discarding someone's drawing is not a thing a convenience
    // should do without being asked.
    let nodes = 0;
    if (options.scene) {
      seedPlaygroundScene(options.scene);
      nodes = options.scene.getAllNodes().size;
    }

    return { sets: SETS.length, tokens, themes: themeIds.length, nodes };
  });
}
