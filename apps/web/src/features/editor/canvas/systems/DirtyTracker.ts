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

  private unsubscribers: (() => void)[] = [];

  subscribe(): void {
    this.unsubscribers.push(
      useSceneStore.subscribe((state, prevState) => {
        if (state.nodes !== prevState.nodes) {
          const currentIds = new Set(state.nodes.keys());
          const prevIds = new Set(prevState.nodes.keys());

          for (const id of currentIds) {
            if (!prevIds.has(id) || state.nodes.get(id) !== prevState.nodes.get(id)) {
              this.dirtyNodes.add(id);
            }
          }
          for (const id of prevIds) {
            if (!currentIds.has(id)) {
              this.dirtyNodes.add(id);
            }
          }
        }
        if (state.rootIds !== prevState.rootIds) {
          for (const id of state.rootIds) {
            this.dirtyNodes.add(id);
          }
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
