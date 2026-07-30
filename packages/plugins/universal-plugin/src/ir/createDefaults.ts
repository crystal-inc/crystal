import type { NodeKind } from './operation';

/** The scalar defaults every created node starts from (defaults ⊕ user config). */
export interface CreateDefaults {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
}

const base = (
  name: string,
  width: number,
  height: number,
): CreateDefaults => ({
  x: 0,
  y: 0,
  width,
  height,
  rotation: 0,
  name,
  opacity: 1,
  visible: true,
  locked: false,
});

/** Host-neutral per-kind creation defaults shared by frontends and adapters. */
export const DEFAULTS: Record<NodeKind, CreateDefaults> = {
  rect: base('Rectangle', 100, 100),
  ellipse: base('Ellipse', 100, 100),
  frame: base('Frame', 100, 100),
  text: base('Text', 100, 20),
  line: base('Line', 100, 0),
};
