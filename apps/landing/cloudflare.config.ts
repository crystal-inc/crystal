import { bindings, defineConfig } from 'cf/config';

/**
 * Every Worker the landing deploys as, by the Vite mode it is built in.
 * Production is the default build (`vinext build`); development
 * (dev.crystal.design) is `vinext build --mode dev`. Local `vinext dev` runs in
 * Vite's own `development` mode and, as before, sees production's settings.
 * Each deployment differs only in its Worker, its hostname, its API and its
 * waitlist: a D1 database (db/migrations) and the namespace its limit counts in.
 */
const DEPLOYMENTS = {
  production: {
    name: 'crystal-landing',
    hostname: 'crystal.design',
    apiOrigin: 'https://api.crystal.design',
    waitlist: {
      name: 'crystal-waitlist',
      id: '7f2105cc-0f34-4748-a38e-1e192d7cfa55',
      limiter: '7301',
    },
  },
  dev: {
    name: 'crystal-landing-dev',
    hostname: 'dev.crystal.design',
    apiOrigin: 'https://dev-api.crystal.design',
    waitlist: {
      name: 'crystal-waitlist-dev',
      id: 'ee2f253e-3e0f-4643-9181-a63899e34d80',
      limiter: '7302',
    },
  },
};

export default defineConfig(({ mode }) => {
  const deployment = mode === 'dev' ? DEPLOYMENTS.dev : DEPLOYMENTS.production;
  return {
    worker: {
      name: deployment.name,
      compatibilityDate: '2026-09-02',
      compatibilityFlags: ['nodejs_compat'],
      entrypoint: 'vinext/server/fetch-handler',
      assets: { notFoundHandling: 'none' },
      domains: [deployment.hostname],
      workersDev: false,
      previewUrls: false,
      observability: { enabled: true },
      env: {
        ASSETS: bindings.assets(),
        API_PUBLIC_ORIGIN: bindings.text(deployment.apiOrigin),
        WAITLIST_DB: bindings.d1({
          id: deployment.waitlist.id,
          name: deployment.waitlist.name,
        }),
        // Signups per address and minute: an office shares one address.
        WAITLIST_LIMITER: bindings.rateLimit({
          namespace: deployment.waitlist.limiter,
          simple: { limit: 10, period: 60 },
        }),
      },
    },
  };
});
