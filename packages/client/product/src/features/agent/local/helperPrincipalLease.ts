/**
 * The local AI helper serves one principal at a time, and two paths need it bound: the
 * Pro device connection (`localAiConnection`) and the on-device design agent. Unbinding
 * the principal ends the helper's session for BOTH, so neither path unbinds while the
 * other still holds it: each holds the lease while it needs the principal, and the
 * helper is unbound only when the last holder releases.
 */
export interface HelperPrincipalLease {
  /** Mark `principalId` as in use until the returned release runs (idempotent). */
  hold(principalId: string): () => Promise<void>;
  /** No holder remains, so unbinding would retire nobody's session. */
  idle(): boolean;
}

export function createHelperPrincipalLease(
  unbind: () => Promise<void>,
): HelperPrincipalLease {
  const holds = new Set<symbol>();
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
  };
}
