import type { ClientHost, LocalAgentHost, LocalAiHost } from '@/platform';

/**
 * The local AI helper serves one principal per PROCESS, and two paths need it bound: the
 * Pro device connection (`localAiConnection`) and the on-device design agent. Unbinding
 * ends the helper's session for both, and a product-services instance is replaced on an
 * account or edition change while the old one is still disposing. So the lease is
 * host-scoped (one per installed `ClientHost`, `helperPrincipalLeaseFor`): every holder,
 * of every services instance, holds it while it needs the principal, and the helper is
 * unbound only once no holder remains — through every host present, so the
 * on-device agent host knows it was unbound and rebinds (and resyncs) on next use.
 */
export interface HelperPrincipalLease {
  /** Mark the principal as in use until the returned release runs (idempotent). */
  hold(principalId: string): () => Promise<void>;
  /** No holder remains, so unbinding would retire nobody's session. */
  idle(): boolean;
  /** Bind the on-device agent host to `principalId` unless it already is. Serialized with unbinds. */
  bindAgent(principalId: string): Promise<void>;
  /** Another binder (the Pro device connection) bound the helper to `principalId`. */
  noteBound(principalId: string): void;
  /**
   * The helper refused a request unserved (it restarted and lost its binding): the next
   * `bindAgent(principalId)` binds again instead of trusting the earlier bind.
   */
  invalidateAgent(principalId: string): void;
}

export interface HelperPrincipalHosts {
  readonly agent?: Pick<LocalAgentHost, 'bindPrincipal'>;
  readonly ai?: Pick<LocalAiHost, 'bindPrincipal'>;
}

export function createHelperPrincipalLease(
  hosts: HelperPrincipalHosts,
): HelperPrincipalLease {
  const holds = new Set<symbol>();
  /** The principal the on-device agent host was last bound to through this lease. */
  let agentBound: string | null = null;
  /** Binds and unbinds run in order, so a late unbind can never follow a newer bind. */
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (step: () => Promise<void>): Promise<void> => {
    const next = queue.then(step);
    queue = next.catch(() => undefined);
    return next;
  };
  const unbind = () =>
    enqueue(async () => {
      // A holder that arrived since the last release binds its own principal.
      if (holds.size > 0) return;
      agentBound = null;
      await Promise.allSettled([
        hosts.agent?.bindPrincipal(null),
        hosts.ai?.bindPrincipal(null),
      ]);
    });
  return {
    hold() {
      const token = Symbol('helper-principal-hold');
      holds.add(token);
      return async () => {
        if (!holds.delete(token)) return;
        if (holds.size === 0) await unbind();
      };
    },
    idle: () => holds.size === 0,
    bindAgent(principalId) {
      const agent = hosts.agent;
      if (!agent) return Promise.reject(new Error('LOCAL_AGENT_UNAVAILABLE'));
      return enqueue(async () => {
        if (agentBound === principalId) return;
        agentBound = null;
        try {
          await hosts.ai?.bindPrincipal(principalId);
          await agent.bindPrincipal(principalId);
          agentBound = principalId;
        } catch (error) {
          // A partial bind must not leave the two native identities disagreeing.
          await Promise.allSettled([
            agent.bindPrincipal(null),
            hosts.ai?.bindPrincipal(null),
          ]);
          throw error;
        }
      });
    },
    noteBound(principalId) {
      if (agentBound !== principalId) agentBound = null;
    },
    invalidateAgent(principalId) {
      if (agentBound === principalId) agentBound = null;
    },
  };
}

const leases = new WeakMap<object, HelperPrincipalLease>();

/** The one lease of this installed host (process). */
export function helperPrincipalLeaseFor(
  host: Pick<ClientHost, 'localAgent' | 'localAi'>,
): HelperPrincipalLease {
  let lease = leases.get(host);
  if (!lease) {
    lease = createHelperPrincipalLease({
      agent: host.localAgent,
      ai: host.localAi,
    });
    leases.set(host, lease);
  }
  return lease;
}
