import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { repoRoot } from '../../../config/paths.ts';
import { AUTH_STACK_IMAGES } from '../../../services/authStack/images.ts';

// Maps each AUTH_STACK_IMAGES key to the docker-compose service that plays the same role.
// All four currently share their name with the compose service, but the map stays explicit
// rather than assuming that, so a future rename on either side fails loudly instead of
// silently comparing the wrong service.
const COMPOSE_SERVICE_BY_ROLE: Readonly<
  Record<keyof typeof AUTH_STACK_IMAGES, string>
> = {
  postgres: 'postgres',
  redis: 'redis',
  minio: 'minio',
  mailpit: 'mailpit',
};

/**
 * Minimal docker-compose parser: locate the `  <service>:` block header, then read the
 * first `image:` line before the next top-level service header starts. Regex-only on
 * purpose (see images.ts's own header comment) — the E2E workspace has no YAML
 * dependency and this file's shape (2-space service names, image on its own line) is
 * simple enough not to need one.
 */
function imageForService(composeSource: string, serviceName: string): string {
  const serviceHeaderPattern = new RegExp(`^  ${serviceName}:\\s*$`);
  const anyServiceHeaderPattern = /^ {2}\S+:\s*$/;
  const imageLinePattern = /^\s+image:\s*(\S+)\s*$/;

  let inService = false;
  for (const line of composeSource.split('\n')) {
    if (serviceHeaderPattern.test(line)) {
      inService = true;
      continue;
    }
    if (!inService) {
      continue;
    }
    if (anyServiceHeaderPattern.test(line)) {
      // Reached the next service's header without an `image:` line in this one.
      break;
    }
    const imageMatch = imageLinePattern.exec(line);
    if (imageMatch) {
      return imageMatch[1]!;
    }
  }
  throw new Error(
    `apps/server/docker-compose.yml has no "image:" line for service "${serviceName}"`,
  );
}

test('the auth stack images match apps/server/docker-compose.yml exactly', () => {
  const composePath = resolve(repoRoot, 'apps/server/docker-compose.yml');
  const composeSource = readFileSync(composePath, 'utf8');

  for (const [role, image] of Object.entries(AUTH_STACK_IMAGES)) {
    const serviceName =
      COMPOSE_SERVICE_BY_ROLE[role as keyof typeof AUTH_STACK_IMAGES];
    assert.equal(
      imageForService(composeSource, serviceName),
      image,
      `AUTH_STACK_IMAGES.${role} must match docker-compose.yml's "${serviceName}" service image`,
    );
  }
});
