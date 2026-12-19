import type { SourceImportFont } from '@repo/engine/import';
import { sha256, sha256Async } from '@repo/shared';
import type { WorkspaceFontResource } from '../design-document/WorkspaceDoc';

interface VerifiedFontBody {
  readonly digest: `sha256:${string}`;
  readonly bytes: Uint8Array;
}

// Registration identity carries authority locally. An IR crossing a worker
// boundary contains only claims, so pair them with verified owned bytes.
const verifiedBodies = new WeakMap<WorkspaceFontResource, VerifiedFontBody>();

export function verifiedSourceFontBody(resource: WorkspaceFontResource) {
  const body = verifiedBodies.get(resource);
  if (!body) return undefined;
  return {
    digest: body.digest,
    byteLength: body.bytes.byteLength,
    copyBytes: () => body.bytes.slice(),
    matches(bytes: Uint8Array): boolean {
      if (body.bytes.byteLength !== bytes.byteLength) return false;
      for (let index = 0; index < bytes.length; index += 1)
        if (body.bytes[index] !== bytes[index]) return false;
      return true;
    },
  };
}

export function copyFontResourceForQueue(
  resource: WorkspaceFontResource,
): WorkspaceFontResource {
  const body = verifiedBodies.get(resource);
  const copy = {
    ...resource,
    bytes: body ? resource.bytes : new Uint8Array(resource.bytes),
  };
  if (body) verifiedBodies.set(copy, body);
  return copy;
}

/** Prepare only digest-backed imports. Legacy fonts retain their ID-addressed write path. */
export async function prepareSourceFonts(
  fonts: readonly SourceImportFont[],
): Promise<WorkspaceFontResource[]> {
  const verified = new Map<Uint8Array, VerifiedFontBody>();
  const resources: WorkspaceFontResource[] = [];
  for (const { bodyDigest, ...font } of fonts) {
    if (bodyDigest !== undefined) {
      let body = verified.get(font.bytes);
      if (!body) {
        const bytes = new Uint8Array(font.bytes);
        const digest = globalThis.crypto?.subtle
          ? await sha256Async(bytes.buffer)
          : sha256(bytes);
        body = { bytes, digest: `sha256:${digest}` };
        verified.set(font.bytes, body);
      }
      if (body.digest !== bodyDigest)
        throw new Error(`Font ${font.id} does not match its body digest`);
      verifiedBodies.set(font, body);
    }
    resources.push(font);
  }
  return resources;
}
