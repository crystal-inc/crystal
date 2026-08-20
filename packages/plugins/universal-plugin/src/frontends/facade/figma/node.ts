/// <reference types="@figma/plugin-typings" />
import type { Paint as NeutralPaint } from '../../../paint';
import type { Stroke as NeutralStroke } from '../../../stroke';
import { type CornerRadius, type NodeId, type ReadableNodeKind, nodeId } from '../../../ir/operation';
import type { ComponentPropertyValue, Effect, RenderedBounds, RichNodeSnapshot } from '../../../ir/read';
import type { ExportNodeOptions, PluginExport } from '../../session/types';
import type { StagedAll } from '../../universal/recorder';
import { figmaConverter } from '../../../convert/figma';
import { figmaConstraintToNeutral, neutralConstraintToFigma } from '../../../convert/figma';
import { makeStrictProxy } from '../unimplemented';
import { Unavailable } from '../../../errors';
import { assertExportTargetSupported } from '../../runtime/export';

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
export function mapFigmaExportSettings(settings?: FigmaExportSettings): ExportNodeOptions {
  if (!settings) return { format: 'png', scale: 1, contentsOnly: true };
  const contentsOnly = settings.contentsOnly ?? true;
  switch (settings.format) {
    case 'PNG':
    case 'JPG': {
      const scale = settings.constraint?.type === 'SCALE' ? settings.constraint.value : 1;
      return { format: settings.format === 'PNG' ? 'png' : 'jpg', scale, contentsOnly };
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
  component: 'COMPONENT',
  componentSet: 'COMPONENT_SET',
  instance: 'INSTANCE',
};

function figmaType(kind: ReadableNodeKind): string {
  const type = FIGMA_TYPE[kind];
  if (type !== null) return type;
  throw new Unavailable('node.type', 'figma', `crystal node kind "${kind}" has no faithful Figma SceneNode type`);
}

/**
 * The RICH read context an existing-node proxy closes over: the neutral snapshot
 * it reads from, plus a `resolve` to build proxies for related nodes (children /
 * parent). Supplied by {@link import('./figmaFacade').figmaFacade} on a rich run.
 */
export interface FigmaRichCtx {
  rich: RichNodeSnapshot;
  resolve(id: NodeId): FigmaNode | null;
}

/**
 * The slice of the figma node API this thin façade re-shapes. Reads/writes are 1:1
 * with a {@link StagedAll} handle; the only conversion is INBOUND paint on `fills`
 * set (figma `Paint[]` → neutral, via {@link figmaConverter}). `type` is present
 * only when the node's kind is known at construction (a freshly created node); a
 * `getNodeById` handle omits it, so reading `.type` there throws `Unimplemented`.
 *
 * `get fills` returns the stored NEUTRAL paints (a bounded read — empty for an
 * existing node that wasn't written this run); `set fills` accepts figma paints.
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
   * figma `node.constraints` — the child's `{ horizontal, vertical }` pin/scale
   * relative to its containing frame. Read/write are figma's own enum
   * (`MIN|CENTER|MAX|STRETCH|SCALE`); the façade maps to/from the neutral value on
   * the staged handle. The getter is a BOUNDED read (the staged buffer — the
   * default `MIN/MIN` for an existing node not written this run).
   */
  get constraints(): Constraints;
  set constraints(v: Constraints);
  get fills(): readonly NeutralPaint[];
  set fills(paints: readonly Paint[]);
  remove(): void;
  appendChild(child: FigmaNode): void;
  insertChild(index: number, child: FigmaNode): void;
  resize(w: number, h: number): void;

  /**
   * figma `node.exportAsync(settings?)` — render THIS node to bytes (PNG/JPG/PDF) or a
   * string (SVG / SVG_STRING). Present only on a SESSION run (the export capability
   * is threaded via the {@link import('../runWithFacade').FacadeContext}); on a
   * one-shot run reaching for it throws `Unimplemented('figma.node.exportAsync')`.
   * Unsupported host-only formats fail with a never-silent `Unavailable`.
   */
  exportAsync(settings?: FigmaExportSettings): Promise<Uint8Array | string>;

  /**
   * figma `instance.setProperties({ [name]: value })` — set one or more
   * component/variant properties on THIS instance. Each entry stages one
   * `set-component-property` op (keyed by the property's stable host key). Present
   * on every node (a write), but only an instance can carry these properties: a
   * non-instance target is REJECTED by the backend adapter with a typed
   * `Unavailable` at commit — never a silent no-op at the host.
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
  /** figma `instance.variantProperties` — a variant/instance's current axis values. */
  get variantProperties(): Record<string, string>;
  /** figma `instance.componentProperties` — the instance's typed `{ type, value }` props. */
  get componentProperties(): Record<string, ComponentPropertyValue>;
}

/**
 * Wrap a recorder {@link StagedAll} handle as a figma node. A pure name map onto
 * the staged read/write surface — no logic beyond the inbound paint conversion —
 * behind {@link makeStrictProxy} so any unmapped figma node API (`node.effects`,
 * `node.constraints`, `node.strokes`, …) throws `Unimplemented('figma.node.<x>')`
 * rather than reading back a silent `undefined`.
 */
export function figmaNodeProxy(
  staged: StagedAll,
  kind?: ReadableNodeKind,
  richCtx?: FigmaRichCtx,
  exportCap?: PluginExport,
): FigmaNode {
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
    get cornerRadius(): CornerRadius {
      // A rich run reads the REAL corner off the existing node; the recorder path
      // reads the bounded write buffer.
      return richCtx && !staged.isStaged('cornerRadius') ? richCtx.rich.cornerRadius : staged.cornerRadius;
    },
    set cornerRadius(v: CornerRadius) {
      staged.cornerRadius = v;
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
    get fills(): readonly NeutralPaint[] {
      return richCtx && !staged.isStaged('fills') ? richCtx.rich.fills : staged.fills;
    },
    set fills(paints: readonly Paint[]) {
      staged.fills = paints.map((p) => figmaConverter.paintToNeutral(p));
    },
    remove(): void {
      staged.remove();
    },
    appendChild(child: FigmaNode): void {
      staged.appendChild({ ref: nodeId(child.id) });
    },
    insertChild(index: number, child: FigmaNode): void {
      staged.insertChild(index, { ref: nodeId(child.id) });
    },
    resize(w: number, h: number): void {
      staged.width = w;
      staged.height = h;
    },
    setProperties(values: Record<string, string | boolean>): void {
      // figma's setProperties writes many at once; the neutral op is per-property,
      // so fan the record out into one `set-component-property` op per entry.
      for (const [defId, value] of Object.entries(values)) staged.setComponentProperty(defId, value);
    },
    setPluginData(key: string, value: string): void {
      staged.setPrivatePluginData(key, value);
    },
    setSharedPluginData(namespace: string, key: string, value: string): void {
      staged.setSharedPluginData(namespace, key, value);
    },
  };

  if (kind !== undefined) {
    Object.defineProperty(impl, 'type', { get: () => figmaType(kind), enumerable: true });
  }

  if (staged.kind === 'text') {
    Object.defineProperty(impl, 'characters', {
      get: () => {
        if (staged.isStaged('characters') || richCtx?.rich.characters === undefined) return staged.characters ?? '';
        return richCtx.rich.characters;
      },
      set: (value: string) => {
        staged.characters = value;
      },
      enumerable: true,
    });
  }

  // On a rich run, expose the read-only rich getters. Without a rich ctx they stay
  // ABSENT, so `makeStrictProxy` keeps throwing `Unimplemented('figma.node.<x>')`
  // for the recorder path — never a silent `undefined`.
  if (richCtx !== undefined) {
    const { rich, resolve } = richCtx;
    Object.defineProperty(impl, 'strokes', { get: () => rich.strokes, enumerable: true });
    Object.defineProperty(impl, 'effects', { get: () => rich.effects, enumerable: true });
    Object.defineProperty(impl, 'children', {
      get: () => rich.childrenIds.map(resolve).filter((n): n is FigmaNode => n !== null),
      enumerable: true,
    });
    Object.defineProperty(impl, 'parent', {
      get: () => (rich.parentId === null ? null : resolve(rich.parentId)),
      enumerable: true,
    });
    Object.defineProperty(impl, 'absoluteBoundingBox', { get: () => rich.renderedBounds ?? null, enumerable: true });
    // `variantProperties` / `componentProperties` exist ONLY on a variant / instance
    // node — a plain node reaching for either throws `Unimplemented`, matching figma
    // (a rectangle has no `.componentProperties`). Absent → the strict proxy throws.
    if (rich.variantProperties !== undefined) {
      Object.defineProperty(impl, 'variantProperties', {
        get: () => {
          const values = { ...rich.variantProperties };
          for (const [key, value] of staged.componentPropertyWrites()) {
            // `Object.hasOwn` rather than `in`: `key` is a `defId` the hosted
            // plugin chose, and `in` is true for `constructor` on any object —
            // so this fabricated a variant property the host never reported.
            if (Object.hasOwn(values, key) && typeof value === 'string') values[key] = value;
          }
          return values;
        },
        enumerable: true,
      });
    }
    if (rich.componentProperties !== undefined) {
      Object.defineProperty(impl, 'componentProperties', {
        get: () => {
          const values = { ...rich.componentProperties };
          for (const [key, value] of staged.componentPropertyWrites()) {
            const previous = values[key];
            values[key] = previous
              ? { ...previous, value }
              : { type: typeof value === 'boolean' ? 'boolean' : 'text', value };
          }
          return values;
        },
        enumerable: true,
      });
    }
  }

  // The EXPORT capability is threaded on a SESSION run; absent on the one-shot path
  // → `exportAsync` stays ABSENT and the strict proxy throws
  // `Unimplemented('figma.node.exportAsync')` (a one-shot run has no export bridge).
  if (exportCap !== undefined) {
    // `async` so an unmappable host-only format from the mapper
    // surfaces as a REJECTED promise, matching figma's async `exportAsync`.
    Object.defineProperty(impl, 'exportAsync', {
      value: async (settings?: FigmaExportSettings): Promise<Uint8Array | string> => {
        const options = mapFigmaExportSettings(settings);
        assertExportTargetSupported(kind, options.format, 'figma');
        return exportCap.exportNode(String(staged.ref), options);
      },
      enumerable: true,
    });
  }

  // The rich getters are attached at runtime (or absent → the proxy throws), so
  // `impl`'s static shape is the non-rich subset; the cast reconciles it with the
  // full `FigmaNode` surface the strict proxy actually guards.
  return makeStrictProxy(impl, 'figma', 'figma.node') as FigmaNode;
}
