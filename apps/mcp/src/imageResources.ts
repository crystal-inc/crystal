import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createCacheScope } from '@repo/shared';
import { createImageArtifacts } from '@repo/shared/node/image-artifacts';
import {
  McpToolError,
  type McpCallContext,
  type McpContent,
} from '@repo/api-contracts/mcp-host/relay';
import type { DesignMcpRuntime } from './registerServer.js';

type ImageArtifact = Awaited<
  ReturnType<ReturnType<typeof createImageArtifacts>['put']>
> & { byteLength: number };
function connectionImages() {
  const scope = createCacheScope();
  const lifetime = new AbortController();
  scope.own(() => lifetime.abort());
  return {
    lifetime,
    scope,
    namespace: randomUUID(),
    resources: scope.boundedMap<string, ImageArtifact>(128),
  };
}

/** Owns image access for the relay's live MCP connections. Disk retention belongs to the artifact store. */
export function createImageResourceRuntime(
  base: DesignMcpRuntime,
  directory: string,
) {
  const artifacts = createImageArtifacts(directory);
  const scope = createCacheScope();
  // The HTTP handler bounds live connections to 64. Their resource indexes are
  // valid until connection close, individually bounded to the last 128 images.
  const connections = scope.map<string, ReturnType<typeof connectionImages>>();
  function connection(context: McpCallContext, create = false) {
    context.signal.throwIfAborted();
    if (scope.disposed)
      throw new McpToolError('The image resource relay is closing.');
    let owner = connections.get(context.connectionId);
    if (!owner && create) {
      owner = connectionImages();
      connections.set(context.connectionId, owner);
    }
    if (!owner) throw new McpToolError('The MCP client connection ended.');
    return owner;
  }
  const runtime: DesignMcpRuntime = {
    async describe(context) {
      connection(context, true);
      return base.describe(context);
    },
    async call(name, input, context) {
      const owner = connection(context, true);
      const signal = AbortSignal.any([context.signal, owner.lifetime.signal]);
      const token = owner.scope.capture();
      const current = () => {
        context.signal.throwIfAborted();
        if (!owner.scope.isCurrent(token))
          throw new McpToolError('The MCP client connection ended.');
      };
      const result = await base.call(name, input, context);
      current();
      if (result.content.filter((item) => item.type === 'image').length > 128)
        throw new McpToolError('Image result exceeded the resource limit.');
      const content: McpContent[] = [];
      for (const item of result.content) {
        content.push(item);
        if (item.type !== 'image') continue;
        if (
          item.mimeType !== 'image/png' &&
          item.mimeType !== 'image/jpeg' &&
          item.mimeType !== 'image/webp'
        )
          throw new McpToolError('Image artifact media type is unsupported.');
        const artifact = await artifacts
          .put(
            { mediaType: item.mimeType, base64: item.data },
            { scope: context.connectionId, signal },
          )
          .catch(() => {
            current();
            throw new McpToolError('Image artifact could not be saved.');
          });
        current();
        const extension =
          artifact.mediaType === 'image/png'
            ? 'png'
            : artifact.mediaType === 'image/jpeg'
              ? 'jpg'
              : 'webp';
        const name = artifact.sha256 + '.' + extension;
        const uri = 'crystal-image://' + owner.namespace + '/' + name;
        owner.resources.delete(uri);
        owner.resources.set(uri, {
          ...artifact,
          byteLength: Buffer.byteLength(item.data, 'base64'),
        });
        content.push({ type: 'text', text: 'Image file: ' + artifact.path });
        content.push({
          type: 'resource_link',
          uri,
          name,
          mimeType: artifact.mediaType,
        });
      }
      return { ...result, content };
    },
    async readResource(uri, context) {
      const owner = connection(context);
      const token = owner.scope.capture();
      const artifact = owner.resources.get(uri);
      if (!artifact)
        throw new McpToolError(
          'Image resource is unavailable for this connection.',
        );
      const signal = AbortSignal.any([context.signal, owner.lifetime.signal]);
      const bytes = await (async () => {
        const file = await open(
          artifact.path,
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        try {
          const info = await file.stat();
          if (!info.isFile() || info.size !== artifact.byteLength)
            throw new Error('Image artifact changed.');
          const bytes = Buffer.alloc(artifact.byteLength);
          let offset = 0;
          while (offset < bytes.length) {
            signal.throwIfAborted();
            const { bytesRead } = await file.read(
              bytes,
              offset,
              bytes.length - offset,
              offset,
            );
            if (!bytesRead) throw new Error('Image artifact changed.');
            offset += bytesRead;
          }
          if (
            (await file.stat()).size !== artifact.byteLength ||
            createHash('sha256').update(bytes).digest('hex') !== artifact.sha256
          )
            throw new Error('Image artifact changed.');
          return bytes;
        } finally {
          await file.close();
        }
      })().catch(() => {
        context.signal.throwIfAborted();
        throw new McpToolError('Image resource is unavailable.');
      });
      context.signal.throwIfAborted();
      if (!owner.scope.isCurrent(token))
        throw new McpToolError('The MCP client connection ended.');
      return {
        contents: [
          { uri, mimeType: artifact.mediaType, blob: bytes.toString('base64') },
        ],
      };
    },
  };
  return {
    runtime,
    releaseConnection(connectionId: string) {
      connections.get(connectionId)?.scope.dispose();
      connections.delete(connectionId);
    },
    close() {
      for (const owner of connections.values()) owner.scope.dispose();
      scope.dispose();
    },
  };
}
