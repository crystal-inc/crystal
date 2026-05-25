/**
 * Shared axios instance for apps/web. Use this for ALL HTTP calls from
 * React-bound code — workspace lists, AI endpoints, future auth, billing,
 * variable token fetches from external URLs, etc.
 *
 * The instance gives us one place to hang interceptors as they're needed:
 * auth header injection, retry strategies, telemetry, error normalisation.
 * No interceptors live here yet — keep this minimal until a real consumer
 * needs one (YAGNI).
 *
 * Renderer-side HTTP (font binaries, fontsource API) has its OWN axios
 * instance inside `@repo/renderer/shapes/text/fonts/fontLoader` because
 * the renderer can't import from apps/web. When a third HTTP consumer
 * appears, lift this to `@repo/shared/http`.
 */
import axios from 'axios';

export const httpClient = axios.create({
  // No baseURL yet — we don't have a backend. When we add one, set it here
  // (or read from `env.VITE_API_BASE_URL`) so feature-level code calls
  // relative paths.
  timeout: 30_000,
});
