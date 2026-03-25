import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import type { BaseShape } from './BaseShape';

type ShapeConstructor = new (node: BaseNode, context: EngineContext) => BaseShape;

export class ShapeFactory {
  private registry = new Map<string, ShapeConstructor>();

  register(type: string, ctor: ShapeConstructor): void {
    this.registry.set(type, ctor);
  }

  create(node: BaseNode, context: EngineContext): BaseShape {
    const Ctor = this.registry.get(node.type);
    if (!Ctor) throw new Error(`No shape registered for type: ${node.type}`);
    const shape = new Ctor(node, context);
    shape.init();
    return shape;
  }

  has(type: string): boolean {
    return this.registry.has(type);
  }
}
