import type { CacheScope } from '@repo/shared';
import {
  isComponentIndexChangeSource,
  type ComponentIndexChange,
  type ComponentIndexReader,
  type LocalSceneView,
} from '@repo/engine/scene';
import { completeChromeCleanup } from './completeChromeCleanup';

interface Binding<Source> {
  source: Source | null;
  token: object | null;
  stop: (() => void) | null;
  revision: number;
}
const binding = <Source>(): Binding<Source> => ({
  source: null,
  token: null,
  stop: null,
  revision: 0,
});
/** Component changes kept for `takeComponentChanges`; past it, `'all'`. */
const MAX_KEPT_COMPONENT_CHANGES = 256;

interface Registry {
  readonly scope: CacheScope;
  invalidate: (() => void) | null;
  readonly local: Binding<LocalSceneView>;
  readonly components: Binding<ComponentIndexReader>;
  /** Changes since the last take; `'all'` when a source was replaced or too many came. */
  componentChanges: ComponentIndexChange[] | 'all';
}
// Listeners capture the registry/token; teardown detaches sources and callbacks.
function listener<Source, Change>(
  state: Registry,
  current: Binding<Source>,
  token: object,
  record?: (change: Change) => void,
) {
  return (change: Change) => {
    if (state.scope.disposed || current.token !== token) return;
    current.revision += 1;
    record?.(change);
    state.invalidate?.();
  };
}
const subscribeLocal = (
  source: LocalSceneView,
  notify: (change: undefined) => void,
) => source.subscribe(() => notify(undefined));
const subscribeComponents = (
  source: ComponentIndexReader,
  notify: (change: ComponentIndexChange) => void,
) =>
  isComponentIndexChangeSource(source)
    ? source.subscribeComponentIndex(notify)
    : null;

/** Owns the paired LocalScene/component subscriptions and their source epochs. */
export class ChromeSourceSubscriptions {
  private readonly state: Registry;

  constructor(scope: CacheScope, invalidate: () => void) {
    this.state = {
      scope,
      invalidate,
      local: binding(),
      components: binding(),
      componentChanges: 'all',
    };
  }
  get localRevision(): number {
    return this.state.local.revision;
  }
  get componentRevision(): number {
    return this.state.components.revision;
  }
  get notifyingComponents(): boolean {
    return Boolean(this.state.components.stop);
  }

  /** The component index changes since the last take, or `'all'` when unknown. */
  takeComponentChanges(): readonly ComponentIndexChange[] | 'all' {
    const changes = this.state.componentChanges;
    this.state.componentChanges = [];
    return changes;
  }

  observe(local: LocalSceneView, components: ComponentIndexReader): void {
    this.replace<LocalSceneView, undefined>(
      this.state.local,
      local,
      subscribeLocal,
    );
    if (this.state.components.source !== components)
      this.state.componentChanges = 'all';
    this.replace(
      this.state.components,
      components,
      subscribeComponents,
      (change: ComponentIndexChange) => {
        const kept = this.state.componentChanges;
        if (kept === 'all') return;
        if (!change || kept.length >= MAX_KEPT_COMPONENT_CHANGES)
          this.state.componentChanges = 'all';
        else kept.push(change);
      },
    );
  }
  private replace<Source, Change>(
    current: Binding<Source>,
    source: Source,
    subscribe: (
      source: Source,
      notify: (change: Change) => void,
    ) => (() => void) | null,
    record?: (change: Change) => void,
  ): void {
    if (current.source === source) return;
    current.stop?.();
    current.source = source;
    const token = {};
    current.token = token;
    current.revision += 1;
    this.state.scope.clear();
    // Assign only after success: a failed subscribe retains the former stop handle.
    current.stop = subscribe(
      source,
      listener<Source, Change>(this.state, current, token, record),
    );
  }
  dispose(): void {
    const state = this.state;
    if (state.invalidate === null) return;
    state.invalidate = null;
    const localStop = state.local.stop,
      componentStop = state.components.stop;
    state.local.source = state.components.source = null;
    state.local.token = state.components.token = null;
    state.local.stop = state.components.stop = null;
    completeChromeCleanup([
      () => localStop?.(),
      () => componentStop?.(),
      () => state.scope.dispose(),
    ]);
  }
}
