import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ClientHost } from '@/platform/ClientHost';

type Session = Pick<
  BrowserAuthSession,
  'getSnapshot' | 'getRequestAuthorization'
>;
/** Native code verifies the bearer identity and reserves its own exact-byte attempt before upload. */
export function createNativeDiagnosticSync(input: {
  host: NonNullable<ClientHost['nativeDiagnostics']>;
  session(): Session | null;
  mode: 'local' | 'remote';
  online?: () => boolean;
  policy?: () => {
    accountId: string;
    allowed: boolean;
    generation: string;
    consent?: {
      accountGeneration: number;
      deviceGeneration: number;
      deviceId: string;
    };
  } | null;
}) {
  let desired: string | null = null;
  let policyGeneration: string | undefined;
  let boundCredential: string | null = null;
  let epoch = 0;
  let disposed = false;
  let initialized = false;
  let running: Promise<void> | undefined;
  let requested = false;
  let clearing = Promise.resolve();
  const online = input.online ?? (() => navigator.onLine);
  function sync(): Promise<void> {
    if (disposed) return Promise.resolve();
    const policy = input.policy?.();
    const authority = input.session();
    const snapshot = authority?.getSnapshot();
    const next = !authority
      ? null
      : snapshot?.status === 'authenticated'
        ? snapshot.principal.userId
        : snapshot?.status === 'unauthenticated'
          ? null
          : desired;
    if (
      !initialized ||
      next !== desired ||
      policy?.generation !== policyGeneration ||
      !policy?.allowed ||
      policy.accountId !== next
    ) {
      initialized = true;
      desired = next;
      policyGeneration = policy?.generation;
      boundCredential = null;
      epoch++;
      clearing = input.host
        .setPrivacyPolicy({ allowed: false })
        .then(() => input.host.setIdentity(null))
        .catch(() => {});
    }
    requested = true;
    if (running) return running;
    running = (async () => {
      do {
        requested = false;
        if (
          disposed ||
          input.mode !== 'remote' ||
          !desired ||
          !online() ||
          !input.policy?.()?.allowed ||
          input.policy?.()?.accountId !== desired
        )
          return;
        const owner = desired;
        const generation = epoch;
        const current = () =>
          !disposed &&
          generation === epoch &&
          input.policy?.()?.allowed === true &&
          input.policy?.()?.accountId === owner &&
          input.policy?.()?.generation === policyGeneration &&
          desired === owner &&
          (() => {
            const snapshot = input.session()?.getSnapshot();
            return (
              snapshot?.status === 'authenticated' &&
              snapshot.principal.userId === owner
            );
          })();
        await clearing;
        const session = input.session();
        if (!session || !current()) continue;
        const authorization = await session.getRequestAuthorization();
        if (!current()) continue;
        const bearer = Object.entries(authorization.headers).find(
          ([key]) => key.toLowerCase() === 'authorization',
        )?.[1];
        if (!bearer?.startsWith('Bearer ')) return;
        if (boundCredential !== authorization.credential) {
          await input.host.setIdentity(bearer);
          if (!current()) continue;
          await input.host.setPrivacyPolicy({
            allowed: true,
            accountId: owner,
            consent: input.policy?.()?.consent,
          });
          if (!current()) continue;
          boundCredential = authorization.credential;
        }
        const reports = await input.host.pending();
        for (const report of reports) {
          if (!current() || !online()) break;
          if (report.owner !== owner) continue;
          try {
            await input.host.upload(report.eventId, bearer);
          } catch {
            // Preserve the failed report without blocking valid reports behind it.
          }
        }
      } while (requested && !disposed);
    })()
      .catch(() => {
        /* Keep reports local; retry on the next authenticated resume. */
      })
      .finally(() => {
        running = undefined;
        if (requested && !disposed) void sync();
      });
    return running;
  }
  return {
    sync,
    async close() {
      disposed = true;
      epoch++;
      desired = null;
      boundCredential = null;
      await input.host.setPrivacyPolicy({ allowed: false }).catch(() => {});
      await input.host.setIdentity(null).catch(() => {});
    },
  };
}
