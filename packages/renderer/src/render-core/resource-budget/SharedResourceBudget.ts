/** Logical renderer quotas. A target/ACK/handle drop is never physical release credit. */
export interface ResourceOwnerIdentity {
  readonly id: string;
  readonly generation: number;
  readonly domain: string;
}
export interface ResourceGeometry {
  readonly deviceWidth: number;
  readonly deviceHeight: number;
  readonly visible: boolean;
}
export interface ResourceBudgetIntent {
  readonly revision: number;
  readonly targetBytes: number;
}
export interface ResourceBudgetReceipt {
  readonly revision: number;
  readonly hostInstance: string;
  readonly observation?: ResourceBudgetObservation;
}
export interface ResourceBudgetObservation extends ResourceBudgetReceipt {
  readonly referenceTargetBytes: number;
  readonly representableMinimumBytes: number;
  readonly configuredTargetBytes: number;
  readonly cacheLimitBytes: number;
  readonly tilePoolBytes: number;
  readonly cpuDecodedLimitBytes: number;
  readonly retainedTextLimitBytes: number;
  /** Budgeted context cache, separate from external textures and drawable footprint. */
  readonly contextBudgetedBytes: number;
  readonly contextPurgeableBytes: number;
  readonly externalEffectBytes: number;
  /** Decoded rasters of encoded registrations, not the encoded source-byte total. */
  readonly cpuEncodedBytesEstimate: number;
  readonly cpuRgbaBytesEstimate: number;
  readonly deviceResidentBytes: number | null;
  readonly pinnedBytes: number | null;
  readonly inFlightBytes: number | null;
  readonly reclaimedBytes: number | null;
  readonly gpuCompleted: boolean | null;
  /** Independent scopes whose footprint this context read cannot measure. No additive summation. */
  readonly auxiliaryDomains?: readonly {
    readonly domain: string;
    readonly sharing: 'independent' | 'context-subset';
    readonly observedBytes: number | null;
  }[];
}
/** Capability-owned: future browser runtimes do not inherit canvas discard. */
export interface ResourceBudgetPort {
  read(): Promise<ResourceBudgetObservation>;
  apply(intent: ResourceBudgetIntent): Promise<ResourceBudgetReceipt>;
  discardDerived(): Promise<void>;
  /** Canvas adapter admission; absent runtimes own their visibility separately. */
  setVisible?(visible: boolean): void;
}
export interface ResourceBudgetRegistration {
  readonly identity: ResourceOwnerIdentity;
  readonly referenceBytes: number;
  /** Native representability, NOT a measured working-set minimum. */
  readonly representableMinimumBytes: number;
  readonly geometry: ResourceGeometry;
  readonly hostInstance?: string;
  readonly appliedBytes?: number;
  readonly initialObservation?: ResourceBudgetObservation;
  readonly minimumBytes?: number;
  readonly demandBytes?: number;
  readonly apply: ResourceBudgetPort['apply'];
  /** Only adapters explicitly permitting derived-cache discard provide this capability. */
  readonly trim?: () => Promise<void>;
}
export type SharedResourceBudgetPolicy =
  | { readonly mode: 'reference-envelope' }
  | { readonly mode: 'independent-reference' }
  | { readonly mode: 'calibrated'; readonly aggregateBytes: number };
interface Owner {
  registration: ResourceBudgetRegistration;
  geometry: ResourceGeometry;
  minimum: number | null;
  demand: number | null;
  target: number;
  applied: number;
  reservation: number;
  revision: number;
  failure: string | null;
  inactive: boolean;
  trimPending: boolean;
  observation: ResourceBudgetObservation | null;
}
const positiveInteger = (value: number) =>
  Number.isSafeInteger(value) && value > 0;
function validGeometry(geometry: ResourceGeometry): boolean {
  return (
    Number.isFinite(geometry.deviceWidth) &&
    geometry.deviceWidth > 0 &&
    Number.isFinite(geometry.deviceHeight) &&
    geometry.deviceHeight > 0 &&
    Number.isFinite(geometry.deviceWidth * geometry.deviceHeight)
  );
}
/** One production owner per editor space; no timers, second-host preparation or private document cache. */
export function createSharedResourceBudget(
  initial: SharedResourceBudgetPolicy = { mode: 'reference-envelope' },
) {
  const owners = new Map<string, Owner>(); // Live allocation registry, not a derived cache.
  let policy = initial;
  let disposed = false;
  let pending = false;
  let running: Promise<void> | null = null;
  let revision = 0;
  let retiredReservationBytes = 0;
  const retiredByDomain = new Map<string, number>();
  function validatePolicy(value: SharedResourceBudgetPolicy) {
    if (value.mode === 'calibrated' && !positiveInteger(value.aggregateBytes))
      throw new Error('Invalid calibrated aggregate');
  }
  validatePolicy(policy);
  const key = (identity: ResourceOwnerIdentity) =>
    JSON.stringify([identity.domain, identity.id]);
  const current = (owner: Owner) =>
    !disposed && owners.get(key(owner.registration.identity)) === owner;
  function plan() {
    const groups = new Map<string, Owner[]>();
    for (const owner of owners.values()) {
      const domain = owner.registration.identity.domain;
      const group = groups.get(domain) ?? [];
      group.push(owner);
      groups.set(domain, group);
    }
    for (const group of groups.values()) {
      const fallback = () => {
        for (const owner of group)
          owner.target = owner.registration.referenceBytes;
      };
      // An unavailable calibrated minimum must not become zero or a cache-subtraction guess.
      if (
        policy.mode === 'independent-reference' ||
        (group.length === 1 && policy.mode !== 'calibrated') ||
        group.some(
          (owner) =>
            !validGeometry(owner.geometry) ||
            owner.failure !== null ||
            (policy.mode === 'calibrated' && owner.minimum === null),
        )
      ) {
        fallback();
        continue;
      }
      const aggregate =
        policy.mode === 'calibrated'
          ? policy.aggregateBytes
          : group.reduce(
              (sum, owner) => sum + owner.registration.referenceBytes,
              0,
            );
      const minima = group.map(
        (owner) =>
          owner.minimum ?? owner.registration.representableMinimumBytes,
      );
      const floor = minima.reduce((sum, value) => sum + value, 0);
      if (!Number.isSafeInteger(aggregate) || floor > aggregate) {
        fallback();
        continue;
      }
      // Qualified demands take precedence only when every visible owner has a current observation.
      const demandReady = group.every(
        (owner) => !owner.geometry.visible || owner.demand !== null,
      );
      const weights = group.map((owner, index) =>
        !owner.geometry.visible
          ? 0
          : demandReady
            ? Math.max(0, owner.demand! - minima[index]!)
            : owner.geometry.deviceWidth * owner.geometry.deviceHeight,
      );
      const sum = weights.reduce((total, weight) => total + weight, 0);
      // Qualified demand is a ceiling on useful additional capacity, not an obligation
      // to fill the entire envelope. Unknown demand still uses geometry provisionally.
      const spare = demandReady
        ? Math.min(aggregate - floor, sum)
        : aggregate - floor;
      let assigned = 0;
      for (let index = 0; index < group.length; index++) {
        const share =
          sum === 0 ? 0 : Math.floor(spare * (weights[index]! / sum));
        group[index]!.target = minima[index]! + share;
        assigned += share;
      }
      // Integer remainder goes to visible owners deterministically; never to hidden Main by role.
      const eligible = group.filter((_, index) => weights[index]! > 0);
      let rest = sum === 0 ? 0 : spare - assigned;
      for (const owner of eligible) {
        if (rest-- <= 0) break;
        owner.target++;
      }
    }
  }
  function schedule() {
    if (disposed) return;
    pending = true;
    if (running) return;
    running = Promise.resolve()
      .then(async () => {
        while (pending && !disposed) {
          pending = false;
          plan();
          const batch = [...owners.values()].sort(
            (a, b) => a.target - a.applied - (b.target - b.applied),
          );
          for (const owner of batch) {
            if (!current(owner)) continue;
            if (owner.trimPending) {
              owner.trimPending = false;
              try {
                await owner.registration.trim?.();
              } catch (error) {
                if (current(owner)) owner.failure = String(error);
              }
            }
            // Inputs arriving during an async barrier are replanned before another quota intent.
            if (pending) break;
            if (!current(owner) || owner.failure) continue;
            const domain = owner.registration.identity.domain;
            const peers = [...owners.values()].filter(
              (value) => value.registration.identity.domain === domain,
            );
            const reserved = peers.reduce(
              (sum, value) => sum + value.reservation,
              0,
            );
            // Reference mode preserves each context's pre-existing reservation.
            // Only an explicitly calibrated envelope can supply additional capacity.
            // Reducing or dropping a donor NEVER releases its reservation here.
            const unassigned =
              policy.mode === 'calibrated'
                ? Math.max(
                    0,
                    policy.aggregateBytes -
                      reserved -
                      (retiredByDomain.get(domain) ?? 0),
                  )
                : 0;
            const target = Math.min(
              owner.target,
              owner.reservation + unassigned,
            );
            if (target === owner.applied) continue;
            const intent = { revision: ++revision, targetBytes: target };
            owner.revision = intent.revision;
            owner.reservation = Math.max(owner.reservation, target);
            try {
              const receipt = await owner.registration.apply(intent);
              if (!current(owner)) continue;
              if (
                receipt.revision !== intent.revision ||
                (owner.registration.hostInstance &&
                  receipt.hostInstance !== owner.registration.hostInstance)
              )
                throw new Error('Stale resource budget receipt');
              owner.applied = target;
              if (
                receipt.observation &&
                receipt.observation.hostInstance === receipt.hostInstance &&
                receipt.observation.revision === intent.revision &&
                receipt.observation.configuredTargetBytes === target
              )
                owner.observation = receipt.observation;
            } catch (error) {
              if (current(owner)) {
                owner.failure = String(error);
                pending = true;
              }
            }
          }
        }
      })
      .finally(() => {
        running = null;
        if (pending) schedule();
      });
  }
  return {
    configure(next: SharedResourceBudgetPolicy) {
      validatePolicy(next);
      policy = next;
      schedule();
    },
    register(registration: ResourceBudgetRegistration) {
      if (disposed) throw new Error('Resource owner is disposed');
      if (
        !positiveInteger(registration.referenceBytes) ||
        !positiveInteger(registration.representableMinimumBytes) ||
        registration.representableMinimumBytes > registration.referenceBytes ||
        !validGeometry(registration.geometry) ||
        !Number.isSafeInteger(registration.identity.generation) ||
        registration.identity.generation < 0 ||
        !registration.identity.id ||
        !registration.identity.domain ||
        (registration.minimumBytes !== undefined &&
          (!positiveInteger(registration.minimumBytes) ||
            registration.minimumBytes <
              registration.representableMinimumBytes)) ||
        (registration.demandBytes !== undefined &&
          (!positiveInteger(registration.demandBytes) ||
            registration.minimumBytes === undefined ||
            registration.demandBytes < registration.minimumBytes))
      )
        throw new Error('Invalid resource registration');
      const id = key(registration.identity);
      if (owners.has(id)) throw new Error('Duplicate resource owner');
      const owner: Owner = {
        registration,
        geometry: registration.geometry,
        minimum: registration.minimumBytes ?? null,
        demand: registration.demandBytes ?? null,
        target: registration.referenceBytes,
        applied: registration.appliedBytes ?? registration.referenceBytes,
        reservation: Math.max(
          registration.appliedBytes ?? registration.referenceBytes,
          registration.referenceBytes,
        ),
        revision: 0,
        failure: null,
        inactive: !registration.geometry.visible,
        trimPending:
          !registration.geometry.visible && registration.trim !== undefined,
        observation: registration.initialObservation ?? null,
      };
      owners.set(id, owner);
      schedule();
      return {
        update(
          geometry: ResourceGeometry,
          demand?: { minimumBytes: number; demandBytes: number },
        ) {
          if (!current(owner) || !validGeometry(geometry)) return;
          if (
            demand &&
            (!positiveInteger(demand.minimumBytes) ||
              !positiveInteger(demand.demandBytes) ||
              demand.minimumBytes < registration.representableMinimumBytes ||
              demand.demandBytes < demand.minimumBytes)
          )
            throw new Error('Invalid qualified demand');
          if (
            owner.geometry.deviceWidth === geometry.deviceWidth &&
            owner.geometry.deviceHeight === geometry.deviceHeight &&
            owner.geometry.visible === geometry.visible &&
            !demand
          )
            return;
          if (geometry.visible) owner.inactive = false;
          else if (!owner.inactive) {
            owner.inactive = true;
            owner.trimPending = registration.trim !== undefined;
          }
          // Demand was qualified for a particular geometry/readiness. Resize invalidates it.
          owner.minimum = demand?.minimumBytes ?? null;
          owner.demand = demand?.demandBytes ?? null;
          owner.geometry = geometry;
          schedule();
        },
        observe(observation: ResourceBudgetObservation) {
          if (
            !current(owner) ||
            observation.revision !== owner.revision ||
            observation.hostInstance !== registration.hostInstance ||
            observation.configuredTargetBytes !== owner.applied
          )
            return false;
          owner.observation = observation;
          return true;
        },
        release() {
          if (!current(owner)) return;
          retiredReservationBytes += owner.reservation;
          const domain = owner.registration.identity.domain;
          retiredByDomain.set(
            domain,
            (retiredByDomain.get(domain) ?? 0) + owner.reservation,
          );
          owners.delete(id);
          schedule();
        },
      };
    },
    read() {
      return {
        policy,
        physicalReclaimedBytes: null,
        retiredReservationBytes,
        owners: [...owners.values()].map((owner) => ({
          identity: owner.registration.identity,
          geometry: owner.geometry,
          targetBytes: owner.target,
          appliedBytes: owner.applied,
          reservationBytes: owner.reservation,
          revision: owner.revision,
          minimumBytes: owner.minimum,
          demandBytes: owner.demand,
          expansionDeferred: owner.target > owner.applied,
          observation: owner.observation,
          failure: owner.failure,
        })),
      };
    },
    async whenIdle() {
      while (running) await running;
    },
    dispose() {
      disposed = true;
      pending = false;
      owners.clear();
      retiredByDomain.clear();
    },
  };
}
export type SharedResourceBudget = ReturnType<
  typeof createSharedResourceBudget
>;
