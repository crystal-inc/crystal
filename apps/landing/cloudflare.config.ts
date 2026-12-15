import { bindings, defineConfig } from 'cf/config';

/**
 * Every Worker the landing deploys as, by the Vite mode it is built in.
 * Production is the default build (`vinext build`); development
 * (dev.crystal.design) is `vinext build --mode dev`. Local `vinext dev` runs in
 * Vite's own `development` mode and, as before, sees production's settings.
 * Each deployment differs only in its Worker, its hostname and its API.
 */
const DEPLOYMENTS = {
  production: {
    name: 'crystal-landing',
    hostname: 'crystal.design',
    apiOrigin: 'https://api.crystal.design',
  },
  dev: {
    name: 'crystal-landing-dev',
    hostname: 'dev.crystal.design',
    apiOrigin: 'https://dev-api.crystal.design',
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
      },
    },
  };
});
