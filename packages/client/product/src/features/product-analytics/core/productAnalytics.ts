import type { CollectionReceipt } from '@/features/analytics-privacy/collectionReceipt';
import type { AnalyticsPrivacyPolicy } from '@repo/api-contracts';
import { AgentAnalyticsOriginSchema } from '@repo/api-contracts';
import type {
  AnalyticsData,
  ProductAnalyticsAck,
  ProductAnalyticsEvent,
} from '@repo/api-contracts';
import type {
  AnalyticsOutbox,
  ConsentAuthority,
  ConsentFence,
} from './analyticsOutbox';
function sameAuthority(
  a: ConsentAuthority | undefined,
  b: ConsentAuthority | null,
): boolean {
  return (
    !!a &&
    !!b &&
    a.accountGeneration === b.accountGeneration &&
    a.deviceGeneration === b.deviceGeneration &&
    a.deviceId === b.deviceId
  );
}
export interface CollectionConsent extends ConsentAuthority {
  purposes: {
    product: boolean;
    replay: boolean;
    diagnostics: boolean;
  };
}
import { createAnalyticsRuntime } from './analyticsRuntime';

type Context = Pick<ProductAnalyticsEvent, 'storage' | 'actor'> &
  Partial<
    Pick<ProductAnalyticsEvent, 'eventId' | 'occurredAt' | 'replaySessionId'>
  > & {
    source?: boolean;
  };
export function createProductAnalytics(input: {
  store: AnalyticsOutbox;
  endpoint: string;
  platform: ProductAnalyticsEvent['platform'];
  build: string;
  mode: 'local' | 'remote';
  authorizedAccount(): string | null;
  send(
    accountId: string,
    events: readonly ProductAnalyticsEvent[],
    signal: AbortSignal,
  ): Promise<ProductAnalyticsAck>;
  online?: () => boolean;
  replaySessionId?: () => string | null;
  permitted?: () => boolean;
  deliveryPermitted?: () => boolean;
}) {
  const launchId = crypto.randomUUID();

  let account: string | null = null;
  let journey = `journey:${JSON.stringify([input.endpoint, launchId])}`;
  let consent: CollectionConsent | null = null;
  let fence: ConsentFence | null = null;
  let lifetime = 0;
  let mutation = 0;
  let enabledAt = 0;
  let transition = Promise.resolve();
  let owner = journey;
  let closed = false;
  let storage: Context['storage'] = 'none';
  let runtime: ReturnType<typeof createAnalyticsRuntime> | undefined;
  let stopRuntime: (() => void) | undefined;
  const pending = new Set<Promise<unknown>>(); // Canonical writes/owner transitions, drained on close.
  const retired = new Set<Promise<void>>();
  const remember = <T>(operation: Promise<T>): Promise<T> => {
    pending.add(operation);
    void operation.finally(() => pending.delete(operation)).catch(() => {});
    return operation;
  };
  void remember(
    input.store.purgeLegacy().then(() => input.store.pruneAll()),
  ).catch(() => {});
  function bindAccount(
    nextAccount: string | null,
    nextStorage?: Context['storage'],
  ) {
    if (closed) return Promise.resolve();
    if (nextStorage !== undefined) storage = nextStorage;
    else if (account !== nextAccount) storage = 'none';
    if (account === nextAccount) return Promise.resolve();
    const previousOwner = owner;
    const previousAccount = account;
    consent = null;
    fence = null;
    lifetime++;
    mutation++;

    account = nextAccount;
    if (nextAccount === null)
      journey = `journey:${JSON.stringify([input.endpoint, crypto.randomUUID()])}`;
    owner = nextAccount
      ? `account:${JSON.stringify([input.endpoint, nextAccount])}`
      : journey;
    const nextOwner = owner;
    stopRuntime?.();
    if (runtime) {
      const closing = runtime.close();
      retired.add(closing);
      void closing.finally(() => retired.delete(closing)).catch(() => {});
    }
    runtime = undefined;
    stopRuntime = undefined;
    const claim = remember(
      (async () => {
        if (previousAccount)
          await input.store.retireCollectionReceipt(previousOwner);
        await input.store.clear(previousOwner);
        // Legacy queues lack consent provenance and are never claimed.
        const existing = await input.store.consent(nextOwner);
        if (!existing) await input.store.clear(nextOwner);
      })(),
    );
    return claim;
  }
  /** Deny synchronously; publish opt-in only after a durable compare-and-swap. */
  function setConsent(
    next: CollectionConsent | null,
    receipt?: CollectionReceipt,
  ) {
    consent = null;
    const ticket = ++mutation;
    if (!next || !sameAuthority(next, fence?.authority ?? null)) lifetime++;
    const currentOwner = owner;
    stopRuntime?.();
    stopRuntime = undefined;
    // Closing aborts an in-flight optional publication before disk work.
    if (runtime) {
      void runtime.close();
      runtime = undefined;
    }
    const operation = transition.then(async () => {
      const previous = await input.store.consent(currentOwner);
      if (next !== null && (ticket !== mutation || owner !== currentOwner))
        return false;
      const authority = next
        ? {
            accountGeneration: next.accountGeneration,
            deviceGeneration: next.deviceGeneration,
            deviceId: next.deviceId,
          }
        : null;
      const cached = receipt
        ? await input.store.readCollectionReceipt(
            currentOwner,
            receipt.deviceChoiceEpoch,
            receipt.fenceEpoch,
          )
        : null;
      const updated = receipt
        ? cached?.status === 'available'
          ? cached.fence
          : null
        : await input.store.transitionConsent(
            currentOwner,
            previous?.epoch ?? null,
            authority,
            next?.purposes.product ?? false,
          );
      if (!updated || ticket !== mutation || owner !== currentOwner)
        return false;
      fence = updated;
      consent = next;
      enabledAt = updated.activatedAt;
      if (!receipt && account && next?.purposes.product) {
        const boundAccount = account;
        runtime = createAnalyticsRuntime({
          store: input.store,
          ownStore: false,
          owner: currentOwner,
          mode: input.mode,
          authorized: () =>
            ticket === mutation &&
            account === boundAccount &&
            !!consent?.purposes.product &&
            input.permitted?.() !== false &&
            input.deliveryPermitted?.() !== false &&
            input.authorizedAccount() === boundAccount,
          beforeSend: async (events) => {
            const durable = await input.store.consent(currentOwner);
            return (
              durable?.epoch === updated.epoch &&
              events.every((event) =>
                sameAuthority(event.consent, updated.authority),
              )
            );
          },
          online:
            input.online ??
            (() => typeof navigator !== 'undefined' && navigator.onLine),
          send: (events, signal) => input.send(boundAccount, events, signal),
        });
        stopRuntime = runtime.start();
      }
      return true;
    });
    transition = operation.then(
      () => {},
      () => {},
    );
    return remember(operation);
  }

  return {
    launchId,
    setRuntimeInfo(info: Pick<ProductAnalyticsEvent, 'platform' | 'build'>) {
      input.platform = info.platform;
      input.build = info.build;
    },
    bindAccount,
    pauseConsent() {
      consent = null;
      mutation++;
      stopRuntime?.();
      stopRuntime = undefined;
      if (runtime) {
        void runtime.close();
        runtime = undefined;
      }
    },
    setConsent,
    async cacheCollectionReceipt(
      policy: AnalyticsPrivacyPolicy,
      deviceChoiceEpoch: string,
      verifiedAt: number,
    ) {
      const currentFence = fence;
      const ticket = mutation;
      const currentOwner = owner;
      if (
        !account ||
        policy.accountId !== account ||
        !currentFence?.authority ||
        !sameAuthority(policy, currentFence.authority)
      )
        return null;
      const receipt = await input.store.cacheCollectionReceipt(
        currentOwner,
        policy,
        deviceChoiceEpoch,
        currentFence.epoch,
        verifiedAt,
      );
      return ticket === mutation && owner === currentOwner ? receipt : null;
    },
    restoreCollectionReceipt(receipt: CollectionReceipt) {
      if (receipt.policy.accountId !== account || receipt.owner !== owner)
        return Promise.resolve(false);
      return setConsent(receipt.policy, receipt);
    },
    pauseDelivery() {
      stopRuntime?.();
      stopRuntime = undefined;
      if (runtime) {
        const closing = runtime.close();
        retired.add(closing);
        void closing.finally(() => retired.delete(closing)).catch(() => {});
        runtime = undefined;
      }
    },
    retireCollectionReceipt() {
      consent = null;
      lifetime++;
      mutation++;
      stopRuntime?.();
      stopRuntime = undefined;
      if (runtime) {
        void runtime.close();
        runtime = undefined;
      }
      return remember(input.store.retireCollectionReceipt(owner));
    },
    expireCollection() {
      consent = null;
      lifetime++;
      mutation++;
      stopRuntime?.();
      stopRuntime = undefined;
      if (runtime) {
        void runtime.close();
        runtime = undefined;
      }
    },
    generation: () => lifetime,
    canCapture: () =>
      input.permitted?.() !== false && !!consent?.purposes.product,
    async agentOrigin(accountId: string, storage: 'local' | 'hosted') {
      const authority = fence?.authority;
      const capturedLifetime = lifetime;
      if (
        closed ||
        input.mode !== 'remote' ||
        account !== accountId ||
        input.permitted?.() === false ||
        !consent?.purposes.product ||
        !authority
      )
        return;
      const installId = await input.store.installationId();
      if (
        closed ||
        lifetime !== capturedLifetime ||
        account !== accountId ||
        input.permitted?.() === false ||
        !consent?.purposes.product ||
        !sameAuthority(authority, fence?.authority ?? null)
      )
        return;
      const origin = AgentAnalyticsOriginSchema.safeParse({
        consent: authority,
        installId,
        launchId,
        platform: input.platform,
        build: input.build,
        storage,
      });
      return origin.success ? origin.data : undefined;
    },
    capture(
      data: AnalyticsData,
      context: Partial<Context> = {},
      boundOwner = owner,
      boundLifetime = lifetime,
    ) {
      if (
        closed ||
        input.permitted?.() === false ||
        !account ||
        !consent?.purposes.product ||
        !fence?.authority ||
        boundOwner !== owner ||
        boundLifetime !== lifetime
      )
        return Promise.resolve();
      if (
        context.source &&
        context.occurredAt &&
        Date.parse(context.occurredAt) < enabledAt
      )
        return Promise.resolve();
      const captureFence = fence;
      const capturedLifetime = lifetime;
      const capturedOwner = boundOwner;
      if (context.source && !capturedOwner.startsWith('account:'))
        return Promise.resolve();
      const {
        source,
        replaySessionId: contextSession,
        ...eventContext
      } = context;
      const candidateSession = Object.hasOwn(context, 'replaySessionId')
        ? contextSession
        : input.replaySessionId?.();
      const replaySessionId =
        candidateSession &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(candidateSession)
          ? candidateSession
          : undefined;
      const event = {
        replaySessionId,
        eventId: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
        storage,
        actor: 'human' as const,
        ...eventContext,
      };
      return remember(
        (async () => {
          const installId = await input.store.installationId();
          if (
            closed ||
            input.permitted?.() === false ||
            capturedLifetime !== lifetime ||
            owner !== capturedOwner ||
            !consent?.purposes.product
          )
            return;
          const envelope: ProductAnalyticsEvent = {
            ...event,
            schemaVersion: 1,
            installId,
            launchId,
            platform: input.platform,
            build: input.build,
            data,
            consent: captureFence.authority!,
          };
          if (source)
            await input.store.appendSource(
              capturedOwner,
              envelope,
              context.occurredAt !== undefined,
              captureFence.epoch,
            );
          else
            await input.store.append(
              capturedOwner,
              envelope,
              captureFence.epoch,
            );
          // The receipt is durable before callers proceed; delivery has its own lifetime.
          if (owner === capturedOwner) void runtime?.flush();
        })(),
      );
    },
    owner: () => owner,
    storage: () => storage,
    replaySessionId: () => input.replaySessionId?.() ?? undefined,
    accountOwner: (accountId: string) =>
      `account:${JSON.stringify([input.endpoint, accountId])}`,
    flush: () => runtime?.flush() ?? Promise.resolve(),
    async snapshot() {
      await Promise.allSettled([...pending]);
      return {
        mode: input.mode,
        health: await input.store.health(owner),
        events: await input.store.readBatch(owner),
      };
    },
    async close() {
      closed = true;
      consent = null;
      lifetime++;
      stopRuntime?.();
      await runtime?.close();
      await Promise.allSettled([...pending, ...retired]);
      await input.store.close();
    },
  };
}

export type ProductAnalytics = ReturnType<typeof createProductAnalytics>;
let installed: ProductAnalytics | null = null;
/** One application owner; a retired StrictMode setup cannot uninstall its replacement. */
export function installProductAnalytics(
  analytics: ProductAnalytics,
): () => void {
  installed = analytics;
  return () => {
    if (installed === analytics) installed = null;
  };
}
export function trackProduct(
  data: AnalyticsData,
  context?: Partial<Context>,
): void {
  void installed?.capture(data, context).catch(() => {
    /* Telemetry must not fail a product operation. */
  });
}
export function bindAnalyticsAccount(
  accountId: string,
  storage: Context['storage'],
): void {
  void installed?.bindAccount(accountId, storage).catch(() => {});
}
export function readLocalAnalytics() {
  return installed?.snapshot() ?? Promise.resolve(null);
}

export function bindProductTracker(context: Partial<Context> = {}) {
  const client = installed;
  const owner = client?.owner();
  const generation = client?.generation();
  const boundContext = {
    storage: client?.storage() ?? 'none',
    replaySessionId: client?.replaySessionId(),
    ...context,
  };
  return (data: AnalyticsData, timing: Partial<Context> = {}) => {
    void client
      ?.capture(data, { ...boundContext, ...timing }, owner, generation)
      .catch(() => {});
  };
}

/** A mounted account lifetime keeps its owner through asynchronous completion/cleanup. */
export function bindAccountProductTracker(
  accountId: string,
  context: Partial<Context> = {},
) {
  const client = installed;
  const owner = client?.accountOwner(accountId);
  const generation = client?.generation();
  return (data: AnalyticsData, timing: Partial<Context> = {}) => {
    void client
      ?.capture(data, { ...context, ...timing }, owner, generation)
      .catch(() => {});
  };
}

export function canCollectProduct(): boolean {
  return installed?.canCapture() ?? false;
}

export function captureAgentAnalyticsOrigin(
  accountId: string,
  storage: 'local' | 'hosted',
) {
  return installed?.agentOrigin(accountId, storage).catch(() => undefined);
}
