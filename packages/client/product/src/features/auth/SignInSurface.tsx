export function SignInSurface({ signInHref }: { signInHref?: string }) {
  return (
    <main className='min-h-screen bg-bg flex items-center justify-center px-6'>
      <section className='w-full max-w-sm rounded-2xl border border-border bg-surface p-8 shadow-lg'>
        <h1 className='text-heading text-foreground'>Sign in to Crystal</h1>
        <p className='mt-3 text-title text-foreground-muted'>
          Your workspace and design runs require an authenticated session.
        </p>
        {signInHref ? (
          <a
            className='mt-6 inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-primary px-4 text-title font-medium text-primary-foreground'
            href={signInHref}
          >
            Continue to sign in
          </a>
        ) : (
          <p className='mt-6 text-section-label text-foreground-muted' role='alert'>
            No identity provider is configured for this product host.
          </p>
        )}
      </section>
    </main>
  );
}
