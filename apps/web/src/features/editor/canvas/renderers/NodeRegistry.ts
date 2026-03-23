import { Container, Graphics, Sprite, Text } from 'pixi.js';
import type { NodeType } from '@/types/nodes/node';

export interface DisplayObjectEntry {
  displayObject: Container;
  type: NodeType;
  parentId: string | null;
  graphics?: Graphics;
  text?: Text;
  label?: Text;
  background?: Graphics;
  mask?: Graphics;
  childContainer?: Container;
  sprite?: Sprite;
  loadingState?: 'loading' | 'loaded' | 'error';
  loadedSrc?: string;
}

export class NodeRegistry {
  private entries = new Map<string, DisplayObjectEntry>();

  get(id: string): DisplayObjectEntry | undefined {
    return this.entries.get(id);
  }

  set(id: string, entry: DisplayObjectEntry): void {
    this.entries.set(id, entry);
  }

  delete(id: string): DisplayObjectEntry | undefined {
    const entry = this.entries.get(id);
    if (entry) {
      this.entries.delete(id);
    }
    return entry;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  allIds(): IterableIterator<string> {
    return this.entries.keys();
  }

  allEntries(): IterableIterator<[string, DisplayObjectEntry]> {
    return this.entries.entries();
  }

  clear(): void {
    this.entries.clear();
  }
}
