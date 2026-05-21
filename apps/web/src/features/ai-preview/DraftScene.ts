/**
 * Tracks which ghost ids belong to the current AI preview cycle.
 * Used by telemetry + accept flow to know what was proposed.
 * Cleanup cascade now lives in LocalScene.handleRealNodeRemoved.
 */
export class DraftScene {
  private readonly ghosts = new Set<string>();

  add(id: string): void { this.ghosts.add(id); }
  has(id: string): boolean { return this.ghosts.has(id); }
  delete(id: string): void { this.ghosts.delete(id); }
  clear(): void { this.ghosts.clear(); }
  size(): number { return this.ghosts.size; }
  ids(): IterableIterator<string> { return this.ghosts.values(); }
}
