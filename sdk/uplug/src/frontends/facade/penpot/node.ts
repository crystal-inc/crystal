import type { Fill } from '@penpot/plugin-types';
import type { Paint as NeutralPaint } from '../../../paint';
import { type CornerRadius, type NodeKind } from '../../../ir/operation';
import type { StagedAll } from '../../universal/recorder';
import { penpotConverter } from '../../../convert/penpot';
import { makeStrictProxy } from '../unimplemented';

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
}

/**
 * Wrap a recorder {@link StagedAll} handle as a penpot shape. A pure name map onto
 * the staged read/write surface — no logic beyond the inbound paint conversion +
 * the boolean-polarity/corner renames — behind {@link makeStrictProxy} so any
 * unmapped penpot shape API (`shape.blur`, `shape.strokes`, `shape.constraintsH`,
 * …) throws `Unimplemented('penpot.node.<x>')` rather than reading back a silent
 * `undefined`.
 */
export function penpotShapeProxy(staged: StagedAll, kind?: NodeKind): PenpotShape {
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
      return staged.cornerRadius;
    },
    set borderRadius(v: CornerRadius) {
      staged.cornerRadius = v;
    },
    get fills(): readonly NeutralPaint[] {
      return staged.fills;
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

  return makeStrictProxy(impl, 'penpot', 'penpot.node');
}
