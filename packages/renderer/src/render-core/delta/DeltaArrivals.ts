import { appendTo, type DeltaWireRegistry } from './deltaWireRegistry';

/** New placements already sent by this delta, in receiver append order. */
export class DeltaArrivals {
  private readonly byParent = new Map<string | null, string[]>();
  private readonly emitted = new Set<number>();
  private readonly registry: DeltaWireRegistry;

  constructor(registry: DeltaWireRegistry) {
    this.registry = registry;
  }

  record(id: string, parent: string | null): void {
    this.emitted.add(this.registry.intern(id));
    this.registry.parentOf.set(id, parent);
    appendTo(this.byParent, parent, id);
  }

  includes(id: string): boolean {
    // A removal retires its wire number. A later arrival of the same authored
    // id needs a new record even if its old number was sent in this delta.
    const wire = this.registry.internedId(id);
    return wire !== undefined && this.emitted.has(wire);
  }

  childrenOf(parent: string | null): readonly string[] | undefined {
    return this.byParent.get(parent);
  }
}
