import type { Export, Fill } from '@penpot/plugin-types';
import type { Stroke as NeutralStroke } from '../../../stroke';
import type { CornerRadius, ReadableNodeKind } from '../../../ir/operation';
import type {
  ComponentPropertyValue,
  Effect,
  RenderedBounds,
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
import { Unavailable } from '../../../errors';
import {
  acceptedComponentPropertyWrites,
  stagedNodeProxy,
  type RichCtx,
  type StagedNodeHost,
} from '../stagedNode';

/** The rich read context a penpot shape proxy closes over (see {@link RichCtx}). */
export type PenpotRichCtx = RichCtx<PenpotShape>;

/**
 * neutral node kind → the penpot `Shape['type']` string a plugin reads back.
 * Penpot has NO line primitive (its frame is a board), so this is the four
 * mappable kinds only: the façade never constructs a `line` handle with a kind.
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
 * so it is deliberately NOT conflated: only the shared `scale` + `format` cross.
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
 * - **Boolean polarity**: penpot stores visibility as `hidden` (INVERSE of the
 *   neutral `visible`) and lock as `blocked`; the setter/getter invert `hidden`
 *   and pass `blocked` straight through, so the neutral `visible`/`locked` mirror
 *   penpot's backend adapter (which inverts the same way outbound).
 * - **Corner**: penpot's `borderRadius` maps to the neutral `cornerRadius`.
 * - **Fills**: penpot `Fill[]` both ways (to and from neutral, via
 *   {@link penpotConverter}).
 *
 * `type` is present only when the node's kind is known at construction (a freshly
 * created node); a `node(id)` / `selection` handle omits it, so reading `.type`
 * there throws `Unimplemented`.
 *
 * `fills` reads penpot fills (the existing shape's on a rich run, else the
 * bounded write buffer) and accepts penpot fills.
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
   * penpot `shape.constraintsHorizontal` / `constraintsVertical`: the two axes
   * are separate props with axis-specific edge names. Read/write penpot's own
   * enums; the façade maps to/from the neutral value on the staged handle.
   * Bounded read (staged buffer, default `left`/`top` for an unwritten node).
   */
  get constraintsHorizontal(): PenpotConstraintHorizontal;
  set constraintsHorizontal(v: PenpotConstraintHorizontal);
  get constraintsVertical(): PenpotConstraintVertical;
  set constraintsVertical(v: PenpotConstraintVertical);
  get fills(): readonly Fill[];
  set fills(fills: readonly Fill[]);
  remove(): void;
  appendChild(child: PenpotShape): void;
  insertChild(index: number, child: PenpotShape): void;
  resize(w: number, h: number): void;

  /**
   * penpot `shape.export(config)`: render THIS shape to bytes (png/jpeg/pdf) or a
   * string (svg). Present only on a SESSION run (the export capability is threaded
   * via the {@link import('../runWithFacade').FacadeContext}); on a one-shot run
   * reaching for it throws `Unimplemented('penpot.node.export')`.
   */
  export(config: Export): Promise<Uint8Array | string>;

  /**
   * Penpot's VARIANT-axis setter (its variant model, penpot#7518): maps one axis
   * to a `set-component-property` op. Penpot has NO figma-style bulk `setProperties`
   * / typed props, so THAT surface throws {@link Unavailable} below.
   */
  setVariantProperty(property: string, value: string): void;
  /**
   * TYPED component properties are UNAVAILABLE on penpot (its plugin API has no
   * BOOLEAN / TEXT / INSTANCE_SWAP model, penpot#7518). This getter always throws
   * `Unavailable`: never-silent, matching the descriptor's penpot `unavailable`.
   */
  get componentProperties(): Record<string, ComponentPropertyValue>;
  /** Figma-style bulk typed setter: UNAVAILABLE on penpot; always throws `Unavailable`. */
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
  /** Penpot `variantProps`: a variant's current axis values (rich run only). */
  get variantProps(): Record<string, string>;
}

const PENPOT_HOST: StagedNodeHost<Fill, Export> = {
  host: 'penpot',
  paintToHost: (paint) => penpotConverter.paintToHost(paint),
  paintToNeutral: (fill) => penpotConverter.paintToNeutral(fill),
  typeName: penpotType,
  mapExport: mapPenpotExportConfig,
  names: { cornerRadius: 'borderRadius', bounds: 'bounds', export: 'export' },
};

/**
 * Wrap a recorder {@link StagedAll} handle as a penpot shape: the shared staged
 * core ({@link stagedNodeProxy}) plus penpot's own members (the inverted
 * `hidden` / `blocked` booleans, per-axis constraints, the variant setter, the
 * unavailable typed component properties, rich `shadows` / `blendMode` and
 * `variantProps`).
 */
export function penpotShapeProxy(
  staged: StagedAll,
  kind?: ReadableNodeKind,
  richCtx?: PenpotRichCtx,
  exportCap?: PluginExport,
): PenpotShape {
  const members = {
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
    // VARIANT axis set maps (penpot's variant model); the neutral op is per-property.
    setVariantProperty(property: string, value: string): void {
      // An axis the instance lacks never throws: the commit skips it with a
      // `componentProperty` degrade warning, and it never reads back as set.
      staged.setComponentProperty(property, value);
    },
    // TYPED props are unavailable on penpot: both the read and the bulk setter throw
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
  // `shadows` = the shadow-typed effects (penpot has no `effects` name; layer
  // blur lives on a separate `blur` object, left `Unimplemented`).
  const rich = richCtx?.rich;
  const richMembers = rich && {
    get shadows(): readonly Effect[] {
      return rich.effects.filter(
        (e) => e.type === 'dropShadow' || e.type === 'innerShadow',
      );
    },
    get blendMode(): string {
      return rich.blendMode;
    },
  };
  // VARIANT axes READ maps on penpot (its variant model). Present only on a
  // variant/instance node → a plain node reaching for `variantProps` throws
  // `Unimplemented`. (Typed `componentProperties` above is UNAVAILABLE regardless.)
  const variants = rich?.variantProperties;
  const variantMembers = variants && {
    get variantProps(): Record<string, string> {
      const values = { ...variants };
      for (const [key, value] of acceptedComponentPropertyWrites(
        staged,
        rich!,
      )) {
        if (key in values && typeof value === 'string') values[key] = value;
      }
      return values;
    },
  };
  return stagedNodeProxy<PenpotShape, Fill, Export>(
    PENPOT_HOST,
    staged,
    kind,
    richCtx,
    exportCap,
    members,
    richMembers ?? {},
    variantMembers ?? {},
  );
}
