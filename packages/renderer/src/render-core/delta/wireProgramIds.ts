import { createCacheScope } from '@repo/shared';

/**
 * The numbering render-core knows program definitions by.
 *
 * A program usage on the wire names its definition by this u32
 * (`programWireId`), and the definition is registered with render-core under
 * the same number. Render-core keeps registered definitions for as long as its
 * context lives — a bulk resets the NODE id space, never the program table —
 * so the numbering belongs to the graph binding that owns that render-core,
 * not to the serializer of whichever page is on screen: every page's
 * serializer writes usages against these ids.
 *
 * Owner: `RenderCoreGraphBinding` (one per render-core binding). Valid for the
 * binding's lifetime; an id is never reused or reassigned. Capacity: one entry
 * per program id the binding's documents have used over the session — bounded
 * by the documents' own program registries. A serializer built without one
 * (tests, standalone tools) owns a private instance.
 */
export class WireProgramIds {
  private readonly cacheScope = createCacheScope();
  private readonly ids = this.cacheScope.map<string, number>();
  private nextId = 1;

  constructor() {
    this.cacheScope.own(() => {
      this.nextId = 1;
    });
  }

  /** Intern a program id; its number never changes once assigned. */
  programIdFor(programId: string): number {
    const existing = this.ids.get(programId);
    if (existing !== undefined) return existing;
    const id = this.nextId++;
    this.ids.set(programId, id);
    return id;
  }

  /** The number a program id was given, without interning one. */
  existingIdFor(programId: string): number | undefined {
    return this.ids.get(programId);
  }

  dispose(): void {
    this.cacheScope.dispose();
  }
}
