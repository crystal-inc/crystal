import { expectTypeOf, it } from 'vitest';
import type { LocalLibraryIdentity } from '@/features/auth/localLibraryIdentity';
import type {
  RpcSessionAuthority,
  BrowserAuthSession,
} from '@/features/auth/authSession';
it('a local binding cannot supply RPC or realtime authority', () => {
  expectTypeOf<LocalLibraryIdentity>().not.toMatchTypeOf<RpcSessionAuthority>();
  expectTypeOf<LocalLibraryIdentity>().not.toMatchTypeOf<
    Pick<BrowserAuthSession, 'requireRealtimeProtocols'>
  >();
});
