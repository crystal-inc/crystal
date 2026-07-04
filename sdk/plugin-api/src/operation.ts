export type NodeId = string & { readonly __node: unique symbol };
export const nodeId = (s: string): NodeId => s as NodeId;

export interface NodeSnapshot {
  readonly id: NodeId;
  readonly kind: 'rect' | 'ellipse' | 'frame' | 'text' | 'path';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly name: string;
}

export type Operation =
  | { kind: 'create'; ref: NodeId; nodeKind: NodeSnapshot['kind'] }
  | { kind: 'set'; ref: NodeId; prop: string; value: unknown }
  | { kind: 'remove'; ref: NodeId };
