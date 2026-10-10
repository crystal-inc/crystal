import type { CacheScope } from '@repo/shared';
import {
  isComponentIndexChangeSource,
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
interface Registry {
  readonly scope: CacheScope;
  invalidate: (() => void) | null;
  readonly local: Binding<LocalSceneView>;
  readonly components: Binding<ComponentIndexReader>;
}
// Listeners capture the registry/token; teardown detaches sources and callbacks.
function listener<Source>(
  state: Registry,
  current: Binding<Source>,
  token: object,
) {
  return () => {
    if (state.scope.disposed || current.token !== token) return;
    current.revision += 1;
    state.invalidate?.();
  };
}
const subscribeLocal = (source: LocalSceneView, notify: () => void) =>
  source.subscribe(notify);
const subscribeComponents = (
  source: ComponentIndexReader,
  notify: () => void,
) =>
  isComponentIndexChangeSource(source)
    ? source.subscribeComponentIndex(notify)
    : null;

/** Owns the paired LocalScene/component subscriptions and their source epochs. */
export class ChromeSourceSubscriptions {
  private readonly state: Registry;

  constructor(scope: CacheScope, invalidate: () => void) {
    this.state = { scope, invalidate, local: binding(), components: binding() };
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

  observe(local: LocalSceneView, components: ComponentIndexReader): void {
    this.replace(this.state.local, local, subscribeLocal);
    this.replace(this.state.components, components, subscribeComponents);
  }
  private replace<Source>(
    current: Binding<Source>,
    source: Source,
    subscribe: (source: Source, notify: () => void) => (() => void) | null,
  ): void {
    if (current.source === source) return;
    current.stop?.();
    current.source = source;
    const token = {};
    current.token = token;
    current.revision += 1;
    this.state.scope.clear();
    // Assign only after success: a failed subscribe retains the former stop handle.
    current.stop = subscribe(source, listener(this.state, current, token));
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
