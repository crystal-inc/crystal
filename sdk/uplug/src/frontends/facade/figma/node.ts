/// <reference types="@figma/plugin-typings" />
import type { Paint as NeutralPaint } from '../../../paint';
import { type CornerRadius, type NodeKind } from '../../../ir/operation';
import type { StagedAll } from '../../universal/recorder';
import { figmaConverter } from '../../../convert/figma';
import { makeStrictProxy } from '../unimplemented';

/** neutral node kind → the figma `SceneNode['type']` string a plugin reads back. */
const FIGMA_TYPE: Record<NodeKind, string> = {
  rect: 'RECTANGLE',
  ellipse: 'ELLIPSE',
  frame: 'FRAME',
  text: 'TEXT',
  line: 'LINE',
};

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
  get fills(): readonly NeutralPaint[];
  set fills(paints: readonly Paint[]);
  resize(w: number, h: number): void;
}

/**
 * Wrap a recorder {@link StagedAll} handle as a figma node. A pure name map onto
 * the staged read/write surface — no logic beyond the inbound paint conversion —
 * behind {@link makeStrictProxy} so any unmapped figma node API (`node.effects`,
 * `node.constraints`, `node.strokes`, …) throws `Unimplemented('figma.node.<x>')`
 * rather than reading back a silent `undefined`.
 */
export function figmaNodeProxy(staged: StagedAll, kind?: NodeKind): FigmaNode {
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
      return staged.cornerRadius;
    },
    set cornerRadius(v: CornerRadius) {
      staged.cornerRadius = v;
    },
    get fills(): readonly NeutralPaint[] {
      return staged.fills;
    },
    set fills(paints: readonly Paint[]) {
      staged.fills = paints.map((p) => figmaConverter.paintToNeutral(p));
    },
    resize(w: number, h: number): void {
      staged.width = w;
      staged.height = h;
    },
  };

  if (kind !== undefined) {
    Object.defineProperty(impl, 'type', { get: () => FIGMA_TYPE[kind], enumerable: true });
  }

  return makeStrictProxy(impl, 'figma', 'figma.node');
}
