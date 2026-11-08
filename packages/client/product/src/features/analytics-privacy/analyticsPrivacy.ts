import { withRequestDeadline } from '@/shared/sync/requestDeadline';
import {
  type CollectionAuthority,
  type CollectionReceipt,
} from './collectionReceipt';
import type {
  AnalyticsPrivacyPolicy,
  AnalyticsConsent,
} from '@repo/api-contracts';
import type { AnalyticsOutbox } from '../product-analytics/core/analyticsOutbox';
import type { ProductAnalytics } from '../product-analytics/core/productAnalytics';

export type PrivacyChoices = AnalyticsPrivacyPolicy['purposes'] & {
  rawMemory: boolean;
};
const OFF: PrivacyChoices = {
  product: false,
  categories: false,
  replay: false,
  diagnostics: false,
  rawMemory: false,
};
export type ErasureRequest = {
  requestId: string;
  status: 'pending' | 'needs_operator' | 'completed';
};
export type PrivacySnapshot = {
  accountId: string | null;
  choices: PrivacyChoices;
  policy: AnalyticsPrivacyPolicy | null;
  busy: boolean;
  error: string | null;
  erasureError: string | null;
  requests: ErasureRequest[];
  invitationDismissed: boolean;
  collectionAuthority: CollectionAuthority | null;
  collectionStatus: 'unknown' | 'online' | 'cached' | 'expired' | 'denied';
};
const EMPTY: PrivacySnapshot = {
  accountId: null,
  choices: OFF,
  policy: null,
  busy: false,
  error: null,
  erasureError: null,
  requests: [],
  invitationDismissed: false,
  collectionAuthority: null,
  collectionStatus: 'unknown',
};
type DeviceChoice = { epoch: string; choices: PrivacyChoices };
export interface PrivacyApi {
  privacyGet(
    input: { deviceId: string },
    options?: { signal?: AbortSignal },
  ): Promise<AnalyticsPrivacyPolicy>;
  privacyUpdate(
    input: {
      deviceId: string;
      expectedRevision: number;
      purposes: AnalyticsPrivacyPolicy['purposes'];
      rawMemory: boolean;
    },
    options?: { signal?: AbortSignal },
  ): Promise<AnalyticsPrivacyPolicy>;
  privacyErase(
    input: { deviceId: string },
    options?: { signal?: AbortSignal },
  ): Promise<ErasureRequest>;
  privacyErasureStatus(
    input: Record<string, never>,
    options?: { signal?: AbortSignal },
  ): Promise<{ requests: ErasureRequest[] }>;
}
export function isTransientPrivacyFailure(error: unknown): boolean {
  if (typeof error === 'string') {
    const status = /^AUTH_SESSION_HTTP_(\d+)$/.exec(error)?.[1];
    if (status !== undefined) {
      const code = Number(status);
      return code === 408 || code === 429 || code >= 500;
    }
    if (/\b(?:401|403)\b|HTTP_(?:400|401|403|404|422)/.test(error))
      return false;
    return /network|fetch|offline|unavailable|timeout|timed out/i.test(error);
  }
  if (!error || typeof error !== 'object') return false;
  if ('status' in error && typeof error.status === 'number')
    return error.status === 408 || error.status === 429 || error.status >= 500;
  if (
    'code' in error &&
    ['UNAUTHORIZED', 'FORBIDDEN', 'BAD_REQUEST', 'VALIDATION_FAILED'].includes(
      String(error.code),
    )
  )
    return false;
  if (
    error instanceof SyntaxError ||
    ('name' in error && error.name === 'ZodError')
  )
    return false;
  if ('cause' in error && error.cause !== undefined)
    return isTransientPrivacyFailure(error.cause);
  return (
    error instanceof Error &&
    /network|fetch|offline|unavailable|timeout|timed out/i.test(error.message)
  );
}

/** Account authority may only be restricted by the device. Unknown and failed reads deny. */
export function createAnalyticsPrivacy(input: {
  endpoint: string;
  store: AnalyticsOutbox;
  collector: ProductAnalytics;
  api(accountId: string): PrivacyApi;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  changed(policy: AnalyticsPrivacyPolicy | null, purge?: boolean): void;
  now?: () => number;
}) {
  let state = EMPTY;
  let lifetime = 0;
  let closed = false;
  let failedClosed = false;
  let deviceId: string | undefined;
  let policy: AnalyticsPrivacyPolicy | null = null;
  let collectionAuthority: CollectionAuthority | null = null;
  let receipt: CollectionReceipt | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let requests = new AbortController();
  const now = input.now ?? Date.now;
  let choiceEpoch: string | undefined;
  let journeyStarted = false;
  let journeyAccount: string | null = null;
  const listeners = new Set<() => void>();
  const dismissedInvitations = new Set<string>(); // Explicit device decisions, owned by this privacy lifetime.
  const invitationKey = (accountId: string, deviceId: string) =>
    `crystal:analytics-privacy-invitation:${JSON.stringify([input.endpoint, accountId, deviceId])}`;
  const invitationDismissed = (accountId: string, deviceId: string) => {
    const key = invitationKey(accountId, deviceId);
    try {
      return (
        dismissedInvitations.has(key) ||
        input.storage.getItem(key) === 'dismissed'
      );
    } catch {
      return dismissedInvitations.has(key);
    }
  };
  const key = (accountId: string) =>
    `crystal:analytics-privacy:${JSON.stringify([input.endpoint, accountId])}`;
  const notify = (next: Partial<PrivacySnapshot>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const read = (accountId: string): DeviceChoice | null => {
    try {
      const value: unknown = JSON.parse(
        input.storage.getItem(key(accountId)) ?? 'null',
      );
      if (
        !value ||
        typeof value !== 'object' ||
        !('epoch' in value) ||
        typeof value.epoch !== 'string' ||
        !('choices' in value) ||
        !value.choices ||
        typeof value.choices !== 'object'
      )
        return null;
      const choices = value.choices;
      if (
        !Object.keys(OFF).every(
          (k) => k in choices && typeof Reflect.get(choices, k) === 'boolean',
        )
      )
        return null;
      return {
        epoch: value.epoch,
        choices: {
          product: Reflect.get(choices, 'product') === true,
          categories: Reflect.get(choices, 'categories') === true,
          replay: Reflect.get(choices, 'replay') === true,
          diagnostics: Reflect.get(choices, 'diagnostics') === true,
          rawMemory: Reflect.get(choices, 'rawMemory') === true,
        },
      };
    } catch {
      return null;
    }
  };
  const cancelRequests = () => {
    requests.abort();
    requests = new AbortController();
  };
  const currentCollection = (): CollectionAuthority | null => {
    const current = collectionAuthority;
    const accountId = state.accountId;
    return !closed &&
      !failedClosed &&
      current &&
      accountId === current.accountId &&
      read(accountId)?.epoch === current.deviceChoiceEpoch &&
      now() >= current.verifiedAt &&
      now() < current.expiresAt
      ? current
      : null;
  };
  const diagnosticCollection = (): CollectionAuthority | null => {
    if (
      !receipt ||
      !receipt.policy.purposes.diagnostics ||
      state.accountId !== receipt.policy.accountId ||
      read(receipt.policy.accountId)?.epoch !== receipt.deviceChoiceEpoch
    )
      return null;
    return {
      ...receipt.policy,
      source: collectionAuthority?.source ?? 'cached',
      expiresAt: receipt.expiresAt,
      verifiedAt: receipt.verifiedAt,
      deviceChoiceEpoch: receipt.deviceChoiceEpoch,
      fenceEpoch: receipt.fenceEpoch,
    };
  };
  const localAllowed = async (
    purpose: 'product' | 'categories' | 'diagnostics',
  ) => {
    const current = currentCollection();
    if (
      !current ||
      !current.purposes[purpose] ||
      (purpose === 'categories' && !current.purposes.product)
    )
      return false;
    const result = await input.store.collectionReceipt(
      input.collector.accountOwner(current.accountId),
      current.deviceChoiceEpoch,
      current.fenceEpoch,
    );
    return (
      !!result &&
      currentCollection() === current &&
      result.policy.deviceId === current.deviceId &&
      result.policy.accountGeneration === current.accountGeneration &&
      result.policy.deviceGeneration === current.deviceGeneration
    );
  };
  const armExpiry = () => {
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
    if (!collectionAuthority) return;
    const expected = collectionAuthority;
    expiryTimer = setTimeout(
      () => {
        if (collectionAuthority !== expected || closed) return;
        collectionAuthority = null;
        policy = null;
        input.collector.expireCollection();
        input.changed(null, false);
        notify({
          policy: null,
          collectionAuthority: null,
          collectionStatus: 'expired',
          busy: false,
          error:
            'Offline sharing permission expired. Collection is off until online permission is verified.',
        });
      },
      Math.max(0, expected.expiresAt - now()),
    );
  };
  const deny = (purge = true) => {
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
    policy = null;
    collectionAuthority = null;
    receipt = null;
    choiceEpoch = undefined;
    const pending = purge
      ? input.collector
          .setConsent(null)
          .then(() => {})
          .catch(() => {
            failedClosed = true;
            notify({
              error:
                'Privacy settings could not be saved. Collection remains off.',
            });
          })
      : Promise.resolve();
    if (!purge) input.collector.pauseConsent();
    input.changed(null, purge);
    return pending;
  };
  const suspendDelivery = () => {
    policy = null;
    input.collector.pauseDelivery();
    const current = currentCollection();
    if (current) {
      collectionAuthority = { ...current, source: 'cached' };
      armExpiry();
    }
    input.changed(null, false);
    notify({
      policy: null,
      collectionAuthority: currentCollection(),
      collectionStatus: currentCollection() ? 'cached' : state.collectionStatus,
    });
  };
  async function activateJourney(ticket: number) {
    const current = currentCollection();
    if (!current?.purposes.product || journeyStarted) return;
    journeyStarted = true;
    await input.collector.capture({ type: 'app.started' }, { actor: 'system' });
    if (ticket !== lifetime) return;
  }
  async function restoreLocal(
    accountId: string,
    choice: DeviceChoice | null,
    ticket: number,
  ): Promise<boolean> {
    if (!choice || failedClosed || closed || ticket !== lifetime) return false;
    const restored = await input.store.readCollectionReceipt(
      input.collector.accountOwner(accountId),
      choice.epoch,
    );
    if (
      ticket !== lifetime ||
      closed ||
      state.accountId !== accountId ||
      read(accountId)?.epoch !== choice.epoch
    )
      return false;
    if (restored.status === 'expired') {
      receipt = restored.receipt;
      collectionAuthority = null;
      policy = null;
      choiceEpoch = choice.epoch;
      input.collector.expireCollection();
      input.changed(null, false);
      notify({
        policy: null,
        collectionAuthority: null,
        collectionStatus: 'expired',
        busy: false,
        choices: choice.choices,
        error:
          'Offline sharing permission expired. Collection is off until online permission is verified.',
      });
      return false;
    }
    if (restored.status !== 'available') return false;
    if (
      !(await input.collector.restoreCollectionReceipt(restored.receipt)) ||
      ticket !== lifetime ||
      closed ||
      read(accountId)?.epoch !== choice.epoch
    )
      return false;
    receipt = restored.receipt;
    choiceEpoch = choice.epoch;
    policy = null;
    collectionAuthority = {
      ...receipt.policy,
      source: 'cached',
      expiresAt: receipt.expiresAt,
      verifiedAt: receipt.verifiedAt,
      deviceChoiceEpoch: receipt.deviceChoiceEpoch,
      fenceEpoch: receipt.fenceEpoch,
    };
    armExpiry();
    await activateJourney(ticket);
    if (ticket !== lifetime || closed) return false;
    input.changed(null, false);
    notify({
      policy: null,
      collectionAuthority,
      collectionStatus: 'cached',
      choices: choice.choices,
      busy: false,
      error: null,
    });
    return true;
  }
  const effective = (
    server: AnalyticsPrivacyPolicy,
    choices: PrivacyChoices,
  ): AnalyticsPrivacyPolicy => ({
    ...server,
    purposes: {
      product: server.purposes.product && choices.product,
      categories: server.purposes.categories && choices.categories,
      replay: server.purposes.replay && choices.replay,
      diagnostics: server.purposes.diagnostics && choices.diagnostics,
    },
    rawMemory: server.rawMemory && choices.rawMemory,
  });
  async function apply(
    server: AnalyticsPrivacyPolicy,
    choice: DeviceChoice | null,
    ticket: number,
  ) {
    if (
      closed ||
      ticket !== lifetime ||
      server.accountId !== state.accountId ||
      server.deviceId !== deviceId ||
      read(server.accountId)?.epoch !== choice?.epoch
    )
      return;
    if (failedClosed) {
      notify({
        busy: false,
        error:
          'Privacy settings could not be saved. Collection remains off. Choose your settings again to retry.',
      });
      return;
    }
    const next = effective(server, choice?.choices ?? OFF);
    const accepted = await input.collector.setConsent({
      ...next,
      ...{ purposes: next.purposes },
    });
    if (!accepted) {
      if (ticket === lifetime)
        notify({
          busy: false,
          error:
            'Privacy permission changed in another window. Refresh settings to continue.',
        });
      return;
    }
    if (
      closed ||
      ticket !== lifetime ||
      read(server.accountId)?.epoch !== choice?.epoch
    )
      return;
    const cached =
      choice && (next.purposes.product || next.purposes.diagnostics)
        ? await input.collector.cacheCollectionReceipt(
            next,
            choice.epoch,
            now(),
          )
        : null;
    if (
      choice &&
      (next.purposes.product || next.purposes.diagnostics) &&
      !cached
    ) {
      failedClosed = true;
      throw new Error('COLLECTION_RECEIPT_STORAGE_FAILED');
    }
    if (
      ticket !== lifetime ||
      closed ||
      read(server.accountId)?.epoch !== choice?.epoch
    )
      return;
    receipt = cached;
    policy = next;
    choiceEpoch = choice?.epoch;
    collectionAuthority = cached
      ? {
          ...cached.policy,
          source: 'verified',
          expiresAt: cached.expiresAt,
          verifiedAt: cached.verifiedAt,
          deviceChoiceEpoch: cached.deviceChoiceEpoch,
          fenceEpoch: cached.fenceEpoch,
        }
      : null;
    armExpiry();
    await activateJourney(ticket);
    if (closed || ticket !== lifetime || policy !== next) return;
    input.changed(next);
    notify({
      policy: next,
      collectionAuthority,
      collectionStatus: collectionAuthority ? 'online' : 'denied',
      choices: choice?.choices ?? OFF,
      busy: false,
      error: null,
    });
    void input.collector.flush();
  }

  async function refresh() {
    const accountId = state.accountId;
    if (!accountId || closed) return;
    const ticket = ++lifetime;
    cancelRequests();
    const requestLifetime = requests.signal;
    const choice = read(accountId);
    suspendDelivery();
    notify({ busy: true, choices: choice?.choices ?? OFF });
    try {
      deviceId = await input.store.privacyDeviceId();
      if (ticket !== lifetime || closed) return;
      notify({
        invitationDismissed:
          invitationDismissed(accountId, deviceId) || choice !== null,
      });
      if (!currentCollection()) await restoreLocal(accountId, choice, ticket);
      if (ticket !== lifetime || closed) return;
      const api = input.api(accountId);
      const response = await withRequestDeadline(requestLifetime, (signal) =>
        api.privacyGet({ deviceId: deviceId! }, { signal }),
      );
      if (ticket !== lifetime || closed) return;
      await apply(response, choice, ticket);
      if (ticket !== lifetime || closed) return;
      try {
        const erasure = await withRequestDeadline(requestLifetime, (signal) =>
          api.privacyErasureStatus({}, { signal }),
        );
        if (ticket === lifetime && !closed)
          notify({ requests: erasure.requests, erasureError: null });
      } catch {
        if (ticket === lifetime && !closed)
          notify({
            erasureError:
              'Removal status is unavailable. Refresh to check confirmation.',
          });
      }
    } catch (error) {
      if (ticket !== lifetime || closed) return;
      if (isTransientPrivacyFailure(error) && !failedClosed) {
        if (!currentCollection()) await restoreLocal(accountId, choice, ticket);
        if (ticket !== lifetime || closed) return;
        if (currentCollection()) {
          input.changed(null, false);
          notify({
            policy: null,
            collectionAuthority: currentCollection(),
            collectionStatus: 'cached',
            busy: false,
            error: null,
          });
          return;
        }
        notify({
          busy: false,
          error:
            state.collectionStatus === 'expired'
              ? 'Offline sharing permission expired. Collection is off until online permission is verified.'
              : 'Privacy settings are unavailable. Collection remains off.',
        });
        return;
      }
      policy = null;
      collectionAuthority = null;
      clearTimeout(expiryTimer);
      expiryTimer = undefined;
      // Authentication/protocol refusal is never an offline grant. Keep already valid
      // queued facts for later verified reconciliation, but revoke the cached receipt.
      await input.collector.retireCollectionReceipt();
      if (ticket !== lifetime || closed) return;
      input.changed(null, false);
      notify({
        policy: null,
        collectionAuthority: null,
        collectionStatus: 'denied',
        busy: false,
        error:
          'Online permission was refused. Collection and uploads are paused.',
      });
    }
  }
  return {
    async verifyActivityAuthority(
      expected: AnalyticsConsent,
    ): Promise<boolean> {
      const current = currentCollection();
      if (
        !current ||
        !current.purposes.categories ||
        !current.purposes.product ||
        current.accountGeneration !== expected.accountGeneration ||
        current.deviceGeneration !== expected.deviceGeneration ||
        current.deviceId !== expected.deviceId
      )
        return false;
      return (
        (await localAllowed('categories')) && currentCollection() === current
      );
    },
    collection: currentCollection,
    diagnosticCollection,
    allowsLocalCollection: localAllowed,
    suspendNetwork() {
      suspendDelivery();
    },
    async refuseNetwork() {
      const ticket = ++lifetime;
      cancelRequests();
      policy = null;
      collectionAuthority = null;
      clearTimeout(expiryTimer);
      expiryTimer = undefined;
      await input.collector.retireCollectionReceipt();
      if (ticket !== lifetime || closed) return;
      input.changed(null, false);
      notify({
        policy: null,
        collectionAuthority: null,
        collectionStatus: 'denied',
        busy: false,
        error:
          'Online permission was refused. Collection and uploads are paused.',
      });
    },
    async bindOffline(accountId: string) {
      if (closed) return;
      const ticket = ++lifetime;
      cancelRequests();
      const previous = state.accountId;
      if (previous !== accountId) {
        deny(false);
        if (previous !== null) input.changed(null, true);
        if (journeyAccount !== accountId) {
          journeyAccount = accountId;
          journeyStarted = false;
        }
        notify({ ...EMPTY, accountId });
      } else suspendDelivery();
      await input.collector.bindAccount(accountId, 'local');
      if (ticket !== lifetime || closed) return;
      deviceId = await input.store.privacyDeviceId();
      if (ticket !== lifetime || closed) return;
      const choice = read(accountId);
      notify({
        busy: true,
        choices: choice?.choices ?? OFF,
        invitationDismissed:
          invitationDismissed(accountId, deviceId) || choice !== null,
      });
      if (
        !(await restoreLocal(accountId, choice, ticket)) &&
        ticket === lifetime &&
        !closed
      )
        notify({
          busy: false,
          collectionAuthority: null,
          collectionStatus:
            state.collectionStatus === 'expired' ? 'expired' : 'unknown',
          error:
            state.collectionStatus === 'expired'
              ? state.error
              : 'No previously verified offline sharing permission. Collection is off.',
        });
    },
    dismissInvitation(accountId: string): boolean {
      if (closed || state.accountId !== accountId || !deviceId) return false;
      const key = invitationKey(accountId, deviceId);
      dismissedInvitations.add(key);
      notify({ invitationDismissed: true });
      try {
        input.storage.setItem(key, 'dismissed');
      } catch {
        /* A storage failure must not obstruct creating. */
      }
      return true;
    },
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    current: () =>
      !failedClosed &&
      state.accountId &&
      read(state.accountId)?.epoch === choiceEpoch
        ? policy
        : null,
    permits(categories = false) {
      const current = currentCollection();
      return (
        !!current?.purposes.product &&
        (!categories || current.purposes.categories)
      );
    },
    bind(
      accountId: string | null,
      options: { preserveJourney?: boolean } = {},
    ) {
      if (state.accountId === accountId) {
        if (accountId && !policy && !state.busy) void refresh();
        return;
      }
      if (accountId !== null) {
        if (journeyAccount !== accountId) {
          journeyAccount = accountId;
          journeyStarted = false;
        }
      } else if (!options.preserveJourney) {
        journeyAccount = null;
        journeyStarted = false;
      }
      const previousAccount = state.accountId;
      lifetime++;
      cancelRequests();
      deny(false);
      if (
        previousAccount !== null &&
        previousAccount !== accountId &&
        !options.preserveJourney
      )
        input.changed(null, true);
      deviceId = undefined;
      notify({ ...EMPTY, accountId });
      if (accountId) void refresh();
    },
    refresh,
    storageChanged(storageKey: string | null) {
      if (
        state.accountId &&
        deviceId &&
        storageKey === invitationKey(state.accountId, deviceId)
      ) {
        notify({
          invitationDismissed:
            invitationDismissed(state.accountId, deviceId) ||
            read(state.accountId) !== null,
        });
        return;
      }
      if (
        state.accountId &&
        (storageKey === null || storageKey === key(state.accountId))
      ) {
        lifetime++;
        deny();
        notify({
          policy: null,
          collectionAuthority: null,
          collectionStatus: 'denied',
        });
        void refresh();
      }
    },
    async update(choices: PrivacyChoices) {
      const accountId = state.accountId;
      if (!accountId || closed) return;
      failedClosed = false;
      const previousPolicy = policy;
      const ticket = ++lifetime;
      cancelRequests();
      const requestLifetime = requests.signal;
      // Storage is synchronous so every tab can consult the deny before reading optional fields.
      const choice = { epoch: crypto.randomUUID(), choices };
      const denied = deny();
      notify({
        policy: null,
        collectionAuthority: null,
        collectionStatus: 'denied',
        busy: true,
        error: null,
        choices,
      });
      try {
        input.storage.setItem(key(accountId), JSON.stringify(choice));
        await denied;
        if (ticket !== lifetime || closed) return;
        if (!deviceId) deviceId = await input.store.privacyDeviceId();
        const api = input.api(accountId);
        const prior =
          previousPolicy ??
          (await withRequestDeadline(requestLifetime, (signal) =>
            api.privacyGet({ deviceId: deviceId! }, { signal }),
          ));
        if (ticket !== lifetime || closed) return;
        const { rawMemory, ...purposes } = choices;
        const response = await withRequestDeadline(requestLifetime, (signal) =>
          api.privacyUpdate(
            {
              deviceId: deviceId!,
              expectedRevision: prior.revision,
              purposes,
              rawMemory,
            },
            { signal },
          ),
        );
        await apply(response, choice, ticket);
      } catch {
        if (ticket === lifetime && !closed) {
          failedClosed = true;
          notify({
            busy: false,
            error:
              'Privacy settings could not be saved. Collection remains off.',
          });
        }
      }
    },
    async erase() {
      failedClosed = false;
      const accountId = state.accountId;
      if (!accountId || closed) return;
      const ticket = ++lifetime;
      cancelRequests();
      const requestLifetime = requests.signal;
      const denied = deny();
      notify({
        policy: null,
        collectionAuthority: null,
        collectionStatus: 'denied',
        busy: true,
        error: null,
        choices: OFF,
      });
      try {
        input.storage.setItem(
          key(accountId),
          JSON.stringify({ epoch: crypto.randomUUID(), choices: OFF }),
        );
        await denied;
        if (ticket !== lifetime || closed) return;
        if (!deviceId) deviceId = await input.store.privacyDeviceId();
        const result = await withRequestDeadline(requestLifetime, (signal) =>
          input
            .api(accountId)
            .privacyErase({ deviceId: deviceId! }, { signal }),
        );
        if (ticket === lifetime && !closed)
          notify({
            busy: false,
            requests: [
              result,
              ...state.requests.filter((r) => r.requestId !== result.requestId),
            ],
          });
      } catch {
        if (ticket === lifetime && !closed)
          notify({
            busy: false,
            error:
              'Removal could not be requested. Collection remains off; try again.',
          });
      }
    },
    close() {
      closed = true;
      lifetime++;
      cancelRequests();
      clearTimeout(expiryTimer);
      deny(false);
      listeners.clear();
      dismissedInvitations.clear();
    },
  };
}
export type AnalyticsPrivacy = ReturnType<typeof createAnalyticsPrivacy>;
let active: AnalyticsPrivacy | null = null;
const watchers = new Set<() => void>();
export function installAnalyticsPrivacy(value: AnalyticsPrivacy) {
  active = value;
  const notify = () => {
    for (const listener of watchers) listener();
  };
  const stop = value.subscribe(notify);
  notify();
  return () => {
    stop();
    if (active === value) {
      active = null;
      notify();
    }
  };
}
export const privacySettings = {
  getSnapshot: () => active?.getSnapshot() ?? EMPTY,
  subscribe(listener: () => void) {
    watchers.add(listener);
    return () => {
      watchers.delete(listener);
    };
  },
  update: (choices: PrivacyChoices) => active?.update(choices),
  dismissInvitation: (accountId: string) =>
    active?.dismissInvitation(accountId) ?? false,
  erase: () => active?.erase(),
  refresh: () => active?.refresh(),
};

/** Snapshot at user submission, before asking the agent to derive optional labels. */
export function captureActivityAuthority(): {
  accountId: string;
  consent: {
    accountGeneration: number;
    deviceGeneration: number;
    deviceId: string;
  };
} | null {
  const policy = active?.collection();
  if (!policy || !active?.permits(true)) return null;
  return {
    accountId: policy.accountId,
    consent: {
      accountGeneration: policy.accountGeneration,
      deviceGeneration: policy.deviceGeneration,
      deviceId: policy.deviceId,
    },
  };
}

/** Local helper authority: check the original verified receipt/fence; hosted execution verifies online independently. */
export async function verifyActivityAuthority(
  expected: AnalyticsConsent,
): Promise<boolean> {
  return (await active?.verifyActivityAuthority(expected)) ?? false;
}
