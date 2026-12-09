export type PluginLifecycleState =
  | 'uninstalled'
  | 'validating'
  | 'installed'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'failed'
  | 'crashed';

export type PluginLifecycleResult =
  | { readonly ok: true; readonly state: PluginLifecycleState }
  | {
      readonly ok: false;
      readonly error: {
        readonly kind: 'InvalidLifecycleTransition';
        readonly from: PluginLifecycleState;
        readonly to: PluginLifecycleState;
      };
    };

const states = (
  ...values: PluginLifecycleState[]
): ReadonlySet<PluginLifecycleState> => new Set(values);

const transitions: Readonly<
  Record<PluginLifecycleState, ReadonlySet<PluginLifecycleState>>
> = Object.freeze({
  uninstalled: states('validating'),
  validating: states('installed', 'failed'),
  installed: states('starting', 'validating', 'uninstalled'),
  starting: states('running', 'failed', 'crashed'),
  running: states('stopping', 'failed', 'crashed'),
  stopping: states('installed', 'failed', 'crashed'),
  failed: states('validating', 'uninstalled'),
  crashed: states('starting', 'uninstalled'),
});

export class PluginLifecycle {
  #state: PluginLifecycleState = 'uninstalled';

  get state(): PluginLifecycleState {
    return this.#state;
  }

  transition(next: PluginLifecycleState): PluginLifecycleResult {
    if (!transitions[this.#state].has(next)) {
      return {
        ok: false,
        error: Object.freeze({
          kind: 'InvalidLifecycleTransition',
          from: this.#state,
          to: next,
        }),
      };
    }
    this.#state = next;
    return { ok: true, state: next };
  }
}
