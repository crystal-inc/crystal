import type { ProviderSignInPorts } from './providerSignIn';

export const E2E_PROVIDER_ACTIVATION_KEY =
  'crystal-e2e-native-provider-activation';
export const E2E_PROVIDER_CAPTURE_KEY = 'crystal-e2e-native-provider-capture';
interface Activation {
  readonly runId: string;
  readonly nonce: string;
  readonly apiOrigin: string;
}
interface Capture extends Activation {
  readonly attemptId: number;
  readonly url: string;
}

/** Only the E2E entrypoint composes this transport. It neither redeems nor fabricates callbacks. */
export function createE2EProviderOpener(input: {
  ports: ProviderSignInPorts;
  apiOrigin: string;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}): ProviderSignInPorts {
  const origin = new URL(input.apiOrigin);
  const isolated =
    origin.protocol === 'http:' &&
    origin.hostname === 'localhost' &&
    !!origin.port &&
    origin.href === `${origin.origin}/`;
  let nextAttempt = 0;
  let current: {
    id: number;
    activation: Activation | null;
    captured: boolean;
  } | null = null;
  const activation = (): Activation | null => {
    const raw = input.storage.getItem(E2E_PROVIDER_ACTIVATION_KEY);
    if (raw === null) return null;
    if (!isolated)
      throw new Error('E2E provider API must be an exact localhost origin');
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error('Invalid E2E provider activation');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid E2E provider activation');
    const record: Record<string, unknown> = { ...value };
    if (
      Object.keys(record).sort().join(',') !== 'apiOrigin,nonce,runId' ||
      record.apiOrigin !== origin.origin ||
      typeof record.runId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,180}$/.test(record.runId) ||
      typeof record.nonce !== 'string' ||
      !/^[a-zA-Z0-9_-]{16,128}$/.test(record.nonce)
    )
      throw new Error('Invalid E2E provider activation');
    return {
      apiOrigin: record.apiOrigin,
      runId: record.runId,
      nonce: record.nonce,
    };
  };
  const clear = (owned: { id: number; activation: Activation | null }) => {
    const raw = input.storage.getItem(E2E_PROVIDER_CAPTURE_KEY);
    if (raw && owned.activation) {
      let captured: Partial<Capture> | null = null;
      try {
        captured = JSON.parse(raw);
      } catch {
        /* Foreign malformed state is not ours to erase. */
      }
      if (
        captured?.attemptId === owned.id &&
        captured.nonce === owned.activation.nonce
      )
        input.storage.removeItem(E2E_PROVIDER_CAPTURE_KEY);
    }
    if (current?.id === owned.id) current = null;
  };
  return {
    async onOpenUrl(handler) {
      const owned = {
        id: ++nextAttempt,
        activation: activation(),
        captured: false,
      };
      const stop = await input.ports.onOpenUrl(handler);
      current = owned;
      return () => {
        stop();
        clear(owned);
      };
    },
    async openUrl(value) {
      const enabled = activation();
      if (enabled === null) return input.ports.openUrl(value);
      const url = new URL(value);
      if (
        url.origin !== origin.origin ||
        url.pathname !== '/auth/oidc/local/start' ||
        url.username ||
        url.password ||
        url.hash ||
        [...url.searchParams.keys()].sort().join(',') !==
          'client,code_challenge,scheme' ||
        url.searchParams.get('client') !== 'native' ||
        !/^crystal-auth(-dev-[a-z0-9]{1,32})?$/.test(
          url.searchParams.get('scheme') ?? '',
        ) ||
        !/^[A-Za-z0-9_-]{43}$/.test(
          url.searchParams.get('code_challenge') ?? '',
        )
      )
        throw new Error('Invalid isolated native provider start URL');
      if (
        !current ||
        current.activation?.nonce !== enabled.nonce ||
        current.activation.runId !== enabled.runId ||
        current.captured
      )
        throw new Error('No unique current native provider listener');
      const record: Capture = {
        ...enabled,
        attemptId: current.id,
        url: url.href,
      };
      input.storage.setItem(E2E_PROVIDER_CAPTURE_KEY, JSON.stringify(record));
      current.captured = true;
    },
  };
}
