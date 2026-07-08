import type { Fill } from '@penpot/plugin-types';
import type { Paint as NeutralPaint } from '../../../paint';
import type { Stroke as NeutralStroke } from '../../../stroke';
import { type CornerRadius, type NodeId, type NodeKind } from '../../../ir/operation';
import type { Effect, RenderedBounds, RichNodeSnapshot } from '../../../ir/read';
import type { StagedAll } from '../../universal/recorder';
import { penpotConverter } from '../../../convert/penpot';
import { makeStrictProxy } from '../unimplemented';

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
const PENPOT_TYPE: Partial<Record<NodeKind, string>> = {
  rect: 'rectangle',
  ellipse: 'ellipse',
  frame: 'board',
  text: 'text',
};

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
  get fills(): readonly NeutralPaint[];
  set fills(fills: readonly Fill[]);
  resize(w: number, h: number): void;

  // --- RICH read getters (present only on a rich run; read-only). Penpot names:
  // its effect vocabulary is `shadows` (drop / inner), its rendered box `bounds`. ---
  get strokes(): readonly NeutralStroke[];
  get shadows(): readonly Effect[];
  get blendMode(): string;
  get children(): readonly PenpotShape[];
  get parent(): PenpotShape | null;
  get bounds(): RenderedBounds | null;
  get characters(): string;
}

/**
 * Wrap a recorder {@link StagedAll} handle as a penpot shape. A pure name map onto
 * the staged read/write surface — no logic beyond the inbound paint conversion +
 * the boolean-polarity/corner renames — behind {@link makeStrictProxy} so any
 * unmapped penpot shape API (`shape.blur`, `shape.strokes`, `shape.constraintsH`,
 * …) throws `Unimplemented('penpot.node.<x>')` rather than reading back a silent
 * `undefined`.
 */
export function penpotShapeProxy(staged: StagedAll, kind?: NodeKind, richCtx?: PenpotRichCtx): PenpotShape {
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
      return richCtx ? richCtx.rich.cornerRadius : staged.cornerRadius;
    },
    set borderRadius(v: CornerRadius) {
      staged.cornerRadius = v;
    },
    get fills(): readonly NeutralPaint[] {
      return richCtx ? richCtx.rich.fills : staged.fills;
    },
    set fills(fills: readonly Fill[]) {
      staged.fills = fills.map((f) => penpotConverter.paintToNeutral(f));
    },
    resize(w: number, h: number): void {
      staged.width = w;
      staged.height = h;
    },
  };

  if (kind !== undefined) {
    Object.defineProperty(impl, 'type', { get: () => PENPOT_TYPE[kind], enumerable: true });
  }

  // On a rich run, expose penpot's read-only rich getters. Without a rich ctx they
  // stay ABSENT, so `makeStrictProxy` keeps throwing `Unimplemented` for the
  // recorder path. `shadows` = the shadow-typed effects (penpot has no `effects`
  // name; layer blur lives on a separate `blur` object, left `Unimplemented`).
  if (richCtx !== undefined) {
    const { rich, resolve } = richCtx;
    Object.defineProperty(impl, 'strokes', { get: () => rich.strokes, enumerable: true });
    Object.defineProperty(impl, 'shadows', {
      get: () => rich.effects.filter((e) => e.type === 'dropShadow' || e.type === 'innerShadow'),
      enumerable: true,
    });
    Object.defineProperty(impl, 'blendMode', { get: () => rich.blendMode, enumerable: true });
    Object.defineProperty(impl, 'children', {
      get: () => rich.childrenIds.map(resolve).filter((n): n is PenpotShape => n !== null),
      enumerable: true,
    });
    Object.defineProperty(impl, 'parent', {
      get: () => (rich.parentId === null ? null : resolve(rich.parentId)),
      enumerable: true,
    });
    Object.defineProperty(impl, 'bounds', { get: () => rich.renderedBounds ?? null, enumerable: true });
    if (rich.characters !== undefined) {
      Object.defineProperty(impl, 'characters', { get: () => rich.characters, enumerable: true });
    }
  }

  // The rich getters are attached at runtime (or absent → the proxy throws), so
  // the cast reconciles `impl`'s non-rich static shape with the full `PenpotShape`.
  return makeStrictProxy(impl, 'penpot', 'penpot.node') as PenpotShape;
}
