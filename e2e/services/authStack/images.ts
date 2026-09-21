/**
 * The containers the E2E auth stack runs, pinned to EXACTLY the images the server's own
 * docker-compose.yml runs locally. One list, guarded by a test that reads that file: a stack that
 * drifts from what developers run would pass E2E against a database or mail server nobody uses.
 */
export const AUTH_STACK_IMAGES = Object.freeze({
  postgres: 'postgres:17-alpine',
  redis: 'redis:7-alpine',
  minio: 'minio/minio:RELEASE.2025-07-23T15-54-02Z',
  mailpit: 'axllent/mailpit:latest',
});
