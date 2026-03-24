import { useSceneStore } from '@/store/scene';
import { useViewportStore } from '@/store/viewport';
import { useSelectionStore } from '@/store/selection';
import { useToolStore } from '@/store/tools';
import { useThemeStore } from '@/store/theme';

export class DirtyTracker {
  dirtyNodes = new Set<string>();
  dirtyViewport = false;
  dirtySelection = false;
  dirtyBackground = false;
  dirtyCursor = false;

  private lastVersion = 0;
  private unsubscribers: (() => void)[] = [];

  subscribe(): void {
    this.unsubscribers.push(
      useSceneStore.subscribe((state) => {
        if (state.version !== this.lastVersion) {
          this.dirtyNodes.add('__all__');
          this.lastVersion = state.version;
        }
      }),

      useViewportStore.subscribe(() => {
        this.dirtyViewport = true;
        this.dirtyBackground = true;
      }),

      useSelectionStore.subscribe(() => {
        this.dirtySelection = true;
      }),

      useToolStore.subscribe(() => {
        this.dirtyCursor = true;
      }),

      useThemeStore.subscribe(() => {
        this.dirtyBackground = true;
        this.dirtySelection = true;
      }),
    );

    this.dirtyViewport = true;
    this.dirtyBackground = true;
    this.dirtySelection = true;
    this.dirtyCursor = true;
  }

  isDirty(): boolean {
    return (
      this.dirtyNodes.size > 0 ||
      this.dirtyViewport ||
      this.dirtySelection ||
      this.dirtyBackground ||
      this.dirtyCursor
    );
  }

  clear(): void {
    this.dirtyNodes.clear();
    this.dirtyViewport = false;
    this.dirtySelection = false;
    this.dirtyBackground = false;
    this.dirtyCursor = false;
  }

  destroy(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.clear();
  }
}
