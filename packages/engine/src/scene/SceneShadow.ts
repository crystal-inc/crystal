import { NodeNames } from './NodeNames';
import type { BaseNode } from '../nodes/types';

/**
 * A scene graph's committed node mirror. It also records which ids it wrote
 * since `track()`, so the graph can publish the next immutable snapshot as
 * the previous one plus those writes instead of copying every node.
 */
export class SceneShadow extends Map<string, BaseNode> {
  /** Written ids in write order; `true` when the id was deleted or newly
   * inserted (it then iterates last). `null` while not tracking, or once the
   * writes outgrew `limit` and a full copy is cheaper anyway. */
  #writes: Map<string, boolean> | null = null;
  #limit = 0;
  #names?: NodeNames;

  acquireNodeNames() {
    this.#names ??= new NodeNames(this.values());
    return this.#names.acquire();
  }

  /** Start a fresh record of at most `limit` ids. */
  track(limit: number): void {
    this.#writes = new Map();
    this.#limit = limit;
  }

  /** The ids written since `track()` (`null` when unknown) and stop tracking. */
  takeWrites(): ReadonlyMap<string, boolean> | null {
    const writes = this.#writes;
    this.#writes = null;
    return writes;
  }

  override set(id: string, node: BaseNode): this {
    const writes = this.#writes;
    if (writes) {
      if (!super.has(id)) this.#moved(writes, id);
      else if (!writes.has(id)) {
        writes.set(id, false);
        if (writes.size > this.#limit) this.#writes = null;
      }
    }
    if (this.#names && !this.#names.update(super.get(id), node))
      this.#names = undefined;
    return super.set(id, node);
  }

  override delete(id: string): boolean {
    if (this.#writes) this.#moved(this.#writes, id);
    if (this.#names && !this.#names.update(super.get(id)))
      this.#names = undefined;
    return super.delete(id);
  }

  override clear(): void {
    this.#writes = null;
    this.#names?.dispose();
    this.#names = undefined;
    super.clear();
  }

  #moved(writes: Map<string, boolean>, id: string): void {
    writes.delete(id);
    writes.set(id, true);
    if (writes.size > this.#limit) this.#writes = null;
  }
}
