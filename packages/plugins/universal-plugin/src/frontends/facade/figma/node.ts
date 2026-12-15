/// <reference types="@figma/plugin-typings" />
import type { Stroke as NeutralStroke } from '../../../stroke';
import type { CornerRadius, ReadableNodeKind } from '../../../ir/operation';
import type {
  ComponentPropertyValue,
  Effect,
  RenderedBounds,
} from '../../../ir/read';
import type { ExportNodeOptions, PluginExport } from '../../session/types';
import type { StagedAll } from '../../universal/recorder';
import { figmaConverter } from '../../../convert/figma';
import {
  figmaConstraintToNeutral,
  neutralConstraintToFigma,
} from '../../../convert/figma';
import { Unavailable } from '../../../errors';
import {
  acceptedComponentPropertyWrites,
  stagedNodeProxy,
  type RichCtx,
  type StagedNodeHost,
} from '../stagedNode';

/** The figma export settings the façade accepts (the host union + the SVG_STRING variant). */
export type FigmaExportSettings = ExportSettings | ExportSettingsSVGString;

/**
 * Map a figma `ExportSettings` onto the neutral {@link ExportNodeOptions}. `PNG`/`JPG`
 * carry a `SCALE` constraint (`WIDTH`/`HEIGHT` are follow-ups → default 1×); `SVG` and
 * `SVG_STRING` both resolve to the neutral `svg`; `PDF` resolves to neutral `pdf`.
 * Any other host format (`JSON_REST_V1`, …) throws a never-silent
 * {@link Unavailable}. Omitted settings = figma's
 * default (`PNG` at 1×, `contentsOnly` true).
 */
export function mapFigmaExportSettings(
  settings?: FigmaExportSettings,
): ExportNodeOptions {
  if (!settings) return { format: 'png', scale: 1, contentsOnly: true };
  const contentsOnly = settings.contentsOnly ?? true;
  switch (settings.format) {
    case 'PNG':
    case 'JPG': {
      const scale =
        settings.constraint?.type === 'SCALE' ? settings.constraint.value : 1;
      return {
        format: settings.format === 'PNG' ? 'png' : 'jpg',
        scale,
        contentsOnly,
      };
    }
    case 'SVG':
    case 'SVG_STRING':
      return { format: 'svg', contentsOnly };
    case 'PDF':
      return { format: 'pdf', contentsOnly };
    default:
      throw new Unavailable(
        'node.export',
        'figma',
        `unsupported export format "${(settings as { format: string }).format}"`,
      );
  }
}
/** neutral node kind → the figma `SceneNode['type']` string a plugin reads back. */
const FIGMA_TYPE: Record<ReadableNodeKind, string | null> = {
  rect: 'RECTANGLE',
  ellipse: 'ELLIPSE',
  frame: 'FRAME',
  text: 'TEXT',
  line: 'LINE',
  group: 'GROUP',
  path: 'VECTOR',
  slice: 'SLICE',
  section: 'SECTION',
  arrow: null,
  image: null,
  polygon: 'POLYGON',
  star: 'STAR',
};

function figmaType(kind: ReadableNodeKind): string {
  const type = FIGMA_TYPE[kind];
  if (type !== null) return type;
  throw new Unavailable(
    'node.type',
    'figma',
    `crystal node kind "${kind}" has no faithful Figma SceneNode type`,
  );
}

/** The rich read context a figma node proxy closes over (see {@link RichCtx}). */
export type FigmaRichCtx = RichCtx<FigmaNode>;

/**
 * The slice of the figma node API this thin façade re-shapes. Reads/writes are 1:1
 * with a {@link StagedAll} handle; `fills` convert figma `Paint[]` to and from
 * neutral both ways (via {@link figmaConverter}). `type` is present
 * only when the node's kind is known at construction (a freshly created node); a
 * `getNodeById` handle omits it, so reading `.type` there throws `Unimplemented`.
 *
 * `fills` reads figma paints (the existing node's on a rich run, else the
 * bounded write buffer) and accepts figma paints.
 */
export interface FigmaNode {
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
  get visible(): boolean;
  set visible(v: boolean);
  get locked(): boolean;
  set locked(v: boolean);
  get cornerRadius(): CornerRadius;
  set cornerRadius(v: CornerRadius);
  /**
   * figma `node.constraints`: the child's `{ horizontal, vertical }` pin/scale
   * relative to its containing frame. Read/write are figma's own enum
   * (`MIN|CENTER|MAX|STRETCH|SCALE`); the façade maps to/from the neutral value on
   * the staged handle. The getter is a BOUNDED read (the staged buffer: the
   * default `MIN/MIN` for an existing node not written this run).
   */
  get constraints(): Constraints;
  set constraints(v: Constraints);
  get fills(): readonly Paint[];
  set fills(paints: readonly Paint[]);
  remove(): void;
  appendChild(child: FigmaNode): void;
  insertChild(index: number, child: FigmaNode): void;
  resize(w: number, h: number): void;

  /**
   * figma `node.exportAsync(settings?)`: render THIS node to bytes (PNG/JPG/PDF) or a
   * string (SVG / SVG_STRING). Present only on a SESSION run (the export capability
   * is threaded via the {@link import('../runWithFacade').FacadeContext}); on a
   * one-shot run reaching for it throws `Unimplemented('figma.node.exportAsync')`.
   * Unsupported host-only formats fail with a never-silent `Unavailable`.
   */
  exportAsync(settings?: FigmaExportSettings): Promise<Uint8Array | string>;

  /**
   * figma `instance.setProperties({ [name]: value })`: set one or more
   * component/variant properties on THIS instance. Each entry stages one
   * `set-component-property` op (keyed by the property's stable host key). Present
   * on every node (a write), but only an instance can carry these properties. An
   * entry the instance cannot take (a property its component lacks, a value of the
   * wrong type, a non-instance target) never throws: the commit skips it with a
   * `componentProperty` degrade warning and the rest of the action lands. It never
   * reads back as set.
   */
  setProperties(values: Record<string, string | boolean>): void;
  setPluginData(key: string, value: string): void;
  setSharedPluginData(namespace: string, key: string, value: string): void;

  // --- RICH read getters (present only on a rich run; read-only) ---
  get strokes(): readonly NeutralStroke[];
  get effects(): readonly Effect[];
  get children(): readonly FigmaNode[];
  get parent(): FigmaNode | null;
  get absoluteBoundingBox(): RenderedBounds | null;
  get characters(): string;
  set characters(value: string);
  /** figma `instance.variantProperties`: a variant/instance's current axis values. */
  get variantProperties(): Record<string, string>;
  /** figma `instance.componentProperties`: the instance's typed `{ type, value }` props. */
  get componentProperties(): Record<string, ComponentPropertyValue>;
}

const FIGMA_HOST: StagedNodeHost<Paint, FigmaExportSettings | undefined> = {
  host: 'figma',
  paintToHost: (paint) => figmaConverter.paintToHost(paint),
  paintToNeutral: (paint) => figmaConverter.paintToNeutral(paint),
  typeName: figmaType,
  mapExport: mapFigmaExportSettings,
  names: {
    cornerRadius: 'cornerRadius',
    bounds: 'absoluteBoundingBox',
    export: 'exportAsync',
  },
};

/**
 * Wrap a recorder {@link StagedAll} handle as a figma node: the shared staged
 * core ({@link stagedNodeProxy}) plus figma's own members (`visible` / `locked`,
 * figma-enum `constraints`, bulk `setProperties`, rich `effects` and the
 * variant / component property reads).
 */
export function figmaNodeProxy(
  staged: StagedAll,
  kind?: ReadableNodeKind,
  richCtx?: FigmaRichCtx,
  exportCap?: PluginExport,
): FigmaNode {
  const members = {
    get visible(): boolean {
      return staged.visible;
    },
    set visible(v: boolean) {
      staged.visible = v;
    },
    get locked(): boolean {
      return staged.locked;
    },
    set locked(v: boolean) {
      staged.locked = v;
    },
    get constraints(): Constraints {
      return {
        horizontal: neutralConstraintToFigma(staged.constraints.horizontal),
        vertical: neutralConstraintToFigma(staged.constraints.vertical),
      };
    },
    set constraints(v: Constraints) {
      staged.constraints = {
        horizontal: figmaConstraintToNeutral(v.horizontal),
        vertical: figmaConstraintToNeutral(v.vertical),
      };
    },
    setProperties(values: Record<string, string | boolean>): void {
      // figma's setProperties writes many at once; the neutral op is per-property,
      // so fan the record out into one `set-component-property` op per entry.
      for (const [defId, value] of Object.entries(values))
        staged.setComponentProperty(defId, value);
    },
  };
  const rich = richCtx?.rich;
  const richMembers = rich && {
    get effects(): readonly Effect[] {
      return rich.effects;
    },
  };
  // `variantProperties` / `componentProperties` exist ONLY on a variant / instance
  // node: a plain node reaching for either throws `Unimplemented`, matching figma
  // (a rectangle has no `.componentProperties`). Absent → the strict proxy throws.
  const variants = rich?.variantProperties;
  const variantMembers = variants && {
    get variantProperties(): Record<string, string> {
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
  const properties = rich?.componentProperties;
  const componentMembers = properties && {
    get componentProperties(): Record<string, ComponentPropertyValue> {
      const values = { ...properties };
      for (const [key, value] of acceptedComponentPropertyWrites(
        staged,
        rich!,
      )) {
        const previous = values[key];
        values[key] = previous
          ? { ...previous, value }
          : { type: typeof value === 'boolean' ? 'boolean' : 'text', value };
      }
      return values;
    },
  };
  return stagedNodeProxy<FigmaNode, Paint, FigmaExportSettings | undefined>(
    FIGMA_HOST,
    staged,
    kind,
    richCtx,
    exportCap,
    members,
    richMembers ?? {},
    variantMembers ?? {},
    componentMembers ?? {},
  );
}
