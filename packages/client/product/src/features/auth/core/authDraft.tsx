import { createContext, use, useMemo, useState, type ReactNode } from 'react';

/** What has been typed into the signed-out screens; a field nobody has touched is absent. */
interface AuthDraft {
  readonly name?: string;
  readonly email?: string;
  readonly password?: string;
}

interface AuthDraftContextValue {
  readonly draft: AuthDraft;
  readonly change: (fields: AuthDraft) => void;
}

const AuthDraftContext = createContext<AuthDraftContextValue | null>(null);

/**
 * Keeps what the visitor typed while they move between the signed-out screens. It lives in memory
 * only, a password included, and goes with those screens once a session opens.
 */
export function AuthDraftProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [draft, setDraft] = useState<AuthDraft>({});
  const value = useMemo(
    () => ({
      draft,
      change: (fields: AuthDraft) =>
        setDraft((current) => ({ ...current, ...fields })),
    }),
    [draft],
  );
  return <AuthDraftContext value={value}>{children}</AuthDraftContext>;
}

export function useAuthDraft(): AuthDraftContextValue {
  const context = use(AuthDraftContext);
  if (!context) {
    throw new Error('Auth screens must be used within <AuthDraftProvider>');
  }
  return context;
}
