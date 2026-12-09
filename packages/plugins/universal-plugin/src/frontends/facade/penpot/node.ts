import type { Export, Fill } from '@penpot/plugin-types';
import type { Paint as NeutralPaint } from '../../../paint';
import type { Stroke as NeutralStroke } from '../../../stroke';
import {
  type CornerRadius,
  type NodeId,
  type ReadableNodeKind,
  nodeId,
} from '../../../ir/operation';
import type {
  ComponentPropertyValue,
  Effect,
  RenderedBounds,
  RichNodeSnapshot,
} from '../../../ir/read';
import type { ExportNodeOptions, PluginExport } from '../../session/types';
import type { StagedAll } from '../../universal/recorder';
import { penpotConverter } from '../../../convert/penpot';
import {
  penpotHorizontalToNeutral,
  penpotVerticalToNeutral,
  neutralConstraintToPenpotHorizontal,
  neutralConstraintToPenpotVertical,
  type PenpotConstraintHorizontal,
  type PenpotConstraintVertical,
} from '../../../convert/penpot';
import { makeStrictProxy } from '../unimplemented';
import { Unavailable } from '../../../errors';
import { assertExportTargetSupported } from '../../runtime/export';

/**
 * The RICH read context an existing-shape proxy closes over: the neutral snapshot
 * plus a `resolve` for related shapes (children / parent). Supplied by
 * {@link import('./penpotFacade').penpotFacade} on a rich run.
 */
export interface PenpotRichCtx {
  rich: RichNodeSnapshot;
  resolve(id: NodeId): PenpotShape | null;
}
/**
 * neutral node kind → the penpot `Shape['type']` string a plugin reads back.
 * Penpot has NO line primitive (its frame is a board), so this is the four
 * mappable kinds only — the façade never constructs a `line` handle with a kind.
 */
const PENPOT_TYPE: Record<ReadableNodeKind, string | null> = {
  rect: 'rectangle',
  ellipse: 'ellipse',
  frame: 'board',
  text: 'text',
  group: 'group',
  image: 'image',
  path: 'path',
  line: null,
  arrow: null,
  slice: null,
  section: null,
  // Penpot has no polygon/star primitive. The explicit static-path degradation
  // + report is Phase-4 Task 4.5; unavailable (null) until then, never silent.
  polygon: null,
  star: null,
};

function penpotType(kind: ReadableNodeKind): string {
  const type = PENPOT_TYPE[kind];
  if (type !== null) return type;
  throw new Unavailable(
    'node.type',
    'penpot',
    `crystal node kind "${kind}" has no faithful Penpot Shape type`,
  );
}

/**
 * Map a penpot `Export` config onto the neutral {@link ExportNodeOptions}. `png`
 * stays `png`, `jpeg` → `jpg`, `svg` stays `svg`, and `pdf` stays `pdf`.
 * Any other host type produces a never-silent {@link Unavailable}. Penpot's `skipChildren`
 * is a DIFFERENT axis from the neutral `contentsOnly` (child inclusion vs box clip),
 * so it is deliberately NOT conflated — only the shared `scale` + `format` cross.
 */
export function mapPenpotExportConfig(config: Export): ExportNodeOptions {
  switch (config.type) {
    case 'png':
      return { format: 'png', scale: config.scale };
    case 'jpeg':
      return { format: 'jpg', scale: config.scale };
    case 'svg':
      return { format: 'svg' };
    case 'pdf':
      return { format: 'pdf' };
    default:
      throw new Unavailable(
        'node.export',
        'penpot',
        `unsupported export type "${(config as { type: string }).type}"`,
      );
  }
}

/**
 * The slice of the penpot shape API this thin façade re-shapes. Reads/writes are
 * 1:1 with a {@link StagedAll} handle EXCEPT the penpot inbound quirks:
 *
 * - **Boolean polarity** — penpot stores visibility as `hidden` (INVERSE of the
 *   neutral `visible`) and lock as `blocked`; the setter/getter invert `hidden`
 *   and pass `blocked` straight through, so the neutral `visible`/`locked` mirror
 *   penpot's backend adapter (which inverts the same way outbound).
 * - **Corner** — penpot's `borderRadius` maps to the neutral `cornerRadius`.
 * - **Fills** — INBOUND paint on `fills` set (penpot `Fill[]` → neutral, via
 *   {@link penpotConverter}).
 *
 * `type` is present only when the node's kind is known at construction (a freshly
 * created node); a `node(id)` / `selection` handle omits it, so reading `.type`
 * there throws `Unimplemented`.
 *
 * `get fills` returns the stored NEUTRAL paints (a bounded read — empty for an
 * existing node that wasn't written this run); `set fills` accepts penpot fills.
 */
export interface PenpotShape {
  readonly id: string;
  readonly type?: string;
  get width(): number;
  get height(): number;
  get x(): number;
  set x(v: number);
  get y(): number;
  set y(v: number);
  get name(): string;
  set name(v: string);
  get opacity(): number;
  set opacity(v: number);
  get hidden(): boolean;
  set hidden(v: boolean);
  get blocked(): boolean;
  set blocked(v: boolean);
  get borderRadius(): CornerRadius;
  set borderRadius(v: CornerRadius);
  /**
   * penpot `shape.constraintsHorizontal` / `constraintsVertical` — the two axes
   * are separate props with axis-specific edge names. Read/write penpot's own
   * enums; the façade maps to/from the neutral value on the staged handle.
   * Bounded read (staged buffer, default `left`/`top` for an unwritten node).
   */
  get constraintsHorizontal(): PenpotConstraintHorizontal;
  set constraintsHorizontal(v: PenpotConstraintHorizontal);
  get constraintsVertical(): PenpotConstraintVertical;
  set constraintsVertical(v: PenpotConstraintVertical);
  get fills(): readonly NeutralPaint[];
  set fills(fills: readonly Fill[]);
  remove(): void;
  appendChild(child: PenpotShape): void;
  insertChild(index: number, child: PenpotShape): void;
  resize(w: number, h: number): void;

  /**
   * penpot `shape.export(config)` — render THIS shape to bytes (png/jpeg/pdf) or a
   * string (svg). Present only on a SESSION run (the export capability is threaded
   * via the {@link import('../runWithFacade').FacadeContext}); on a one-shot run
   * reaching for it throws `Unimplemented('penpot.node.export')`.
   */
  export(config: Export): Promise<Uint8Array | string>;

  /**
   * Penpot's VARIANT-axis setter (its variant model, penpot#7518) — maps one axis
   * to a `set-component-property` op. Penpot has NO figma-style bulk `setProperties`
   * / typed props, so THAT surface throws {@link Unavailable} below.
   */
  setVariantProperty(property: string, value: string): void;
  /**
   * TYPED component properties are UNAVAILABLE on penpot (its plugin API has no
   * BOOLEAN / TEXT / INSTANCE_SWAP model, penpot#7518). This getter always throws
   * `Unavailable` — never-silent, matching the descriptor's penpot `unavailable`.
   */
  get componentProperties(): Record<string, ComponentPropertyValue>;
  /** Figma-style bulk typed setter — UNAVAILABLE on penpot; always throws `Unavailable`. */
  setProperties(values: Record<string, string | boolean>): void;
  setPluginData(key: string, value: string): void;
  setSharedPluginData(namespace: string, key: string, value: string): void;

  // --- RICH read getters (present only on a rich run; read-only). Penpot names:
  // its effect vocabulary is `shadows` (drop / inner), its rendered box `bounds`. ---
  get strokes(): readonly NeutralStroke[];
  get shadows(): readonly Effect[];
  get blendMode(): string;
  get children(): readonly PenpotShape[];
  get parent(): PenpotShape | null;
  get bounds(): RenderedBounds | null;
  get characters(): string;
  set characters(value: string);
  /** Penpot `variantProps` — a variant's current axis values (rich run only). */
  get variantProps(): Record<string, string>;
}

/**
 * Wrap a recorder {@link StagedAll} handle as a penpot shape. A pure name map onto
 * the staged read/write surface — no logic beyond the inbound paint conversion +
 * the boolean-polarity/corner renames — behind {@link makeStrictProxy} so any
 * unmapped penpot shape API (`shape.blur`, `shape.strokes`, `shape.constraintsH`,
 * …) throws `Unimplemented('penpot.node.<x>')` rather than reading back a silent
 * `undefined`.
 */
export function penpotShapeProxy(
  staged: StagedAll,
  kind?: ReadableNodeKind,
  richCtx?: PenpotRichCtx,
  exportCap?: PluginExport,
): PenpotShape {
  const impl = {
    get id(): string {
      return String(staged.ref);
    },
    get width(): number {
      return staged.width;
    },
    get height(): number {
      return staged.height;
    },
    get x(): number {
      return staged.x;
    },
    set x(v: number) {
      staged.x = v;
    },
    get y(): number {
      return staged.y;
    },
    set y(v: number) {
      staged.y = v;
    },
    get name(): string {
      return staged.name;
    },
    set name(v: string) {
      staged.name = v;
    },
    get opacity(): number {
      return staged.opacity;
    },
    set opacity(v: number) {
      staged.opacity = v;
    },
    get hidden(): boolean {
      return !staged.visible;
    },
    set hidden(v: boolean) {
      staged.visible = !v;
    },
    get blocked(): boolean {
      return staged.locked;
    },
    set blocked(v: boolean) {
      staged.locked = v;
    },
    get borderRadius(): CornerRadius {
      return richCtx && !staged.isStaged('cornerRadius')
        ? richCtx.rich.cornerRadius
        : staged.cornerRadius;
    },
    set borderRadius(v: CornerRadius) {
      staged.cornerRadius = v;
    },
    get constraintsHorizontal(): PenpotConstraintHorizontal {
      return neutralConstraintToPenpotHorizontal(staged.constraints.horizontal);
    },
    set constraintsHorizontal(v: PenpotConstraintHorizontal) {
      // Write the FULL neutral pair (the recorder emits both axes as one op);
      // preserve the current vertical value from the staged buffer.
      staged.constraints = {
        ...staged.constraints,
        horizontal: penpotHorizontalToNeutral(v),
      };
    },
    get constraintsVertical(): PenpotConstraintVertical {
      return neutralConstraintToPenpotVertical(staged.constraints.vertical);
    },
    set constraintsVertical(v: PenpotConstraintVertical) {
      staged.constraints = {
        ...staged.constraints,
        vertical: penpotVerticalToNeutral(v),
      };
    },
    get fills(): readonly NeutralPaint[] {
      return richCtx && !staged.isStaged('fills')
        ? richCtx.rich.fills
        : staged.fills;
    },
    set fills(fills: readonly Fill[]) {
      staged.fills = fills.map((f) => penpotConverter.paintToNeutral(f));
    },
    remove(): void {
      staged.remove();
    },
    appendChild(child: PenpotShape): void {
      staged.appendChild({ ref: nodeId(child.id) });
    },
    insertChild(index: number, child: PenpotShape): void {
      staged.insertChild(index, { ref: nodeId(child.id) });
    },
    resize(w: number, h: number): void {
      staged.width = w;
      staged.height = h;
    },
    setPluginData(key: string, value: string): void {
      staged.setPrivatePluginData(key, value);
    },
    setSharedPluginData(namespace: string, key: string, value: string): void {
      staged.setSharedPluginData(namespace, key, value);
    },
    // VARIANT axis set maps (penpot's variant model); the neutral op is per-property.
    setVariantProperty(property: string, value: string): void {
      staged.setComponentProperty(property, value);
    },
    // TYPED props are unavailable on penpot — both the read and the bulk setter throw
    // `Unavailable` (never-silent) rather than exposing a shape penpot can't back.
    get componentProperties(): Record<string, ComponentPropertyValue> {
      throw new Unavailable(
        'penpot.componentProperties',
        'penpot',
        'penpot has no typed component-property plugin model (penpot#7518)',
      );
    },
    setProperties(_values: Record<string, string | boolean>): void {
      throw new Unavailable(
        'penpot.setProperties',
        'penpot',
        'penpot has no per-instance typed component-property setter (penpot#7518)',
      );
    },
  };

  if (kind !== undefined) {
    Object.defineProperty(impl, 'type', {
      get: () => penpotType(kind),
      enumerable: true,
    });
  }

  if (staged.kind === 'text') {
    Object.defineProperty(impl, 'characters', {
      get: () => {
        if (
          staged.isStaged('characters') ||
          richCtx?.rich.characters === undefined
        )
          return staged.characters ?? '';
        return richCtx.rich.characters;
      },
      set: (value: string) => {
        staged.characters = value;
      },
      enumerable: true,
    });
  }

  // On a rich run, expose penpot's read-only rich getters. Without a rich ctx they
  // stay ABSENT, so `makeStrictProxy` keeps throwing `Unimplemented` for the
  // recorder path. `shadows` = the shadow-typed effects (penpot has no `effects`
  // name; layer blur lives on a separate `blur` object, left `Unimplemented`).
  if (richCtx !== undefined) {
    const { rich, resolve } = richCtx;
    Object.defineProperty(impl, 'strokes', {
      get: () => rich.strokes,
      enumerable: true,
    });
    Object.defineProperty(impl, 'shadows', {
      get: () =>
        rich.effects.filter(
          (e) => e.type === 'dropShadow' || e.type === 'innerShadow',
        ),
      enumerable: true,
    });
    Object.defineProperty(impl, 'blendMode', {
      get: () => rich.blendMode,
      enumerable: true,
    });
    Object.defineProperty(impl, 'children', {
      get: () =>
        rich.childrenIds
          .map(resolve)
          .filter((n): n is PenpotShape => n !== null),
      enumerable: true,
    });
    Object.defineProperty(impl, 'parent', {
      get: () => (rich.parentId === null ? null : resolve(rich.parentId)),
      enumerable: true,
    });
    Object.defineProperty(impl, 'bounds', {
      get: () => rich.renderedBounds ?? null,
      enumerable: true,
    });
    // VARIANT axes READ maps on penpot (its variant model). Present only on a
    // variant/instance node → a plain node reaching for `variantProps` throws
    // `Unimplemented`. (Typed `componentProperties` above is UNAVAILABLE regardless.)
    if (rich.variantProperties !== undefined) {
      Object.defineProperty(impl, 'variantProps', {
        get: () => {
          const values = { ...rich.variantProperties };
          for (const [key, value] of staged.componentPropertyWrites()) {
            if (typeof value === 'string') values[key] = value;
          }
          return values;
        },
        enumerable: true,
      });
    }
  }

  // The EXPORT capability is threaded on a SESSION run; absent on the one-shot path
  // → `export` stays ABSENT and the strict proxy throws
  // `Unimplemented('penpot.node.export')` (a one-shot run has no export bridge).
  if (exportCap !== undefined) {
    // `async` so an unmappable host-only type from the mapper
    // surfaces as a REJECTED promise, matching penpot's async `export`.
    Object.defineProperty(impl, 'export', {
      value: async (config: Export): Promise<Uint8Array | string> => {
        const options = mapPenpotExportConfig(config);
        assertExportTargetSupported(kind, options.format, 'penpot');
        return exportCap.exportNode(String(staged.ref), options);
      },
      enumerable: true,
    });
  }

  // The rich getters are attached at runtime (or absent → the proxy throws), so
  // the cast reconciles `impl`'s non-rich static shape with the full `PenpotShape`.
  return makeStrictProxy(impl, 'penpot', 'penpot.node') as PenpotShape;
}
