import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  createMcpServer,
  type DesignMcpRuntime,
  type DesignMcpCallContext,
} from '../src/registerServer.js';
import { createFileResourceRuntime } from '../src/fileResources.js';

const image = {
  type: 'image' as const,
  mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9a0AAAAASUVORK5CYII=',
};
const signal = new AbortController().signal;
const base: DesignMcpRuntime = {
  async describe() {
    return {
      tools: [{ name: 'capture', inputSchema: { type: 'object' } }],
      instructions: '',
    };
  },
  async call() {
    return { content: [image], structuredContent: { width: 1 } };
  },
};

test('MCP image output keeps image bytes and exposes a file and resource on its own connection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-image-resource-'));
  const calls: DesignMcpCallContext[] = [];
  const images = createFileResourceRuntime(
    {
      ...base,
      call(name, input, context) {
        calls.push(context);
        return base.call(name, input, context);
      },
    },
    directory,
  );
  const clients: Client[] = [];
  const servers: Awaited<ReturnType<typeof createMcpServer>>[] = [];
  async function connect(connectionId: string) {
    const server = await createMcpServer(images.runtime, connectionId, signal);
    servers.push(server);
    server.onclose = () => images.releaseConnection(connectionId);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: connectionId, version: '1' });
    clients.push(client);
    await client.connect(clientTransport);
    return client;
  }
  try {
    const first = await connect('first');
    const second = await connect('second');
    assert.ok(first.getServerCapabilities()?.resources);
    assert.deepEqual(await first.listResources(), { resources: [] });
    const result = CallToolResultSchema.parse(
      await first.callTool({
        name: 'capture',
        _meta: { 'claudecode/toolUseId': 'native-image-call' },
      }),
    );
    assert.equal(calls[0]?.connectionId, 'first');
    assert.deepEqual(calls[0]?.request?.meta, {
      'claudecode/toolUseId': 'native-image-call',
    });
    assert.ok(['number', 'string'].includes(typeof calls[0]?.request?.id));
    assert.deepEqual(result.content[0], image);
    const pathText = result.content.find((item) => item.type === 'text');
    assert.ok(pathText?.type === 'text');
    assert.ok(pathText.text.startsWith('Image file: '));
    const path = pathText.text.slice('Image file: '.length);
    assert.ok(path.startsWith(directory));
    assert.equal((await readFile(path)).toString('base64'), image.data);
    const link = result.content.find((item) => item.type === 'resource_link');
    assert.ok(link?.type === 'resource_link');
    assert.equal(link.mimeType, image.mimeType);
    // A client that shows structured output in place of the text still gets each file's path.
    assert.deepEqual(result.structuredContent, {
      width: 1,
      artifacts: [{ path, uri: link.uri, mimeType: image.mimeType }],
    });
    const resource = await first.readResource({ uri: link.uri });
    assert.deepEqual(resource.contents, [
      { uri: link.uri, mimeType: image.mimeType, blob: image.data },
    ]);
    await assert.rejects(second.readResource({ uri: link.uri }), /unavailable/);
    await assert.rejects(
      first.readResource({ uri: 'file://' + path }),
      /unavailable/,
    );
    assert.deepEqual(await first.readResource({ uri: link.uri }), resource);
    images.releaseConnection('first');
    await assert.rejects(
      first.readResource({ uri: link.uri }),
      /connection ended/,
    );
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await Promise.all(servers.map((server) => server.close()));
    images.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('MCP exported PDF output becomes a file and a resource, never inline bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-file-resource-'));
  const pdf = Buffer.from('%PDF-1.7\n').toString('base64');
  const files = createFileResourceRuntime(
    {
      ...base,
      async call() {
        return {
          structuredContent: { files: [] },
          content: [
            { type: 'text', text: '{"files":[]}' },
            {
              type: 'resource',
              resource: {
                uri: 'crystal-export://Card.pdf',
                mimeType: 'application/pdf',
                blob: pdf,
              },
            },
          ],
        };
      },
    },
    directory,
  );
  const server = await createMcpServer(files.runtime, 'only', signal);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'only', version: '1' });
  await client.connect(clientTransport);
  try {
    const result = CallToolResultSchema.parse(
      await client.callTool({ name: 'capture' }),
    );

    assert.equal(
      result.content.some((item) => item.type === 'resource'),
      false,
    );
    const pathText = result.content.find(
      (item) => item.type === 'text' && item.text.startsWith('File: '),
    );
    assert.ok(pathText?.type === 'text');
    const path = pathText.text.slice('File: '.length);
    assert.ok(path.startsWith(directory) && path.endsWith('.pdf'));
    assert.equal((await readFile(path)).toString('base64'), pdf);
    const link = result.content.find((item) => item.type === 'resource_link');
    assert.ok(link?.type === 'resource_link');
    assert.equal(link.mimeType, 'application/pdf');
    assert.deepEqual(result.structuredContent, {
      files: [],
      artifacts: [{ path, uri: link.uri, mimeType: 'application/pdf' }],
    });
    assert.deepEqual((await client.readResource({ uri: link.uri })).contents, [
      { uri: link.uri, mimeType: 'application/pdf', blob: pdf },
    ]);
  } finally {
    await client.close();
    await server.close();
    files.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('connection closure cannot publish an image after an asynchronous call completes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-image-resource-'));
  let complete!: () => void;
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const images = createFileResourceRuntime(
    {
      ...base,
      async call() {
        await pending;
        return { content: [image] };
      },
    },
    directory,
  );
  const context = { connectionId: 'closing', signal };
  try {
    await images.runtime.describe(context);
    const call = images.runtime.call('capture', {}, context);
    images.releaseConnection(context.connectionId);
    complete();
    await assert.rejects(call, /connection ended/);
    images.close();
    await assert.rejects(images.runtime.describe(context), /closing/);
  } finally {
    images.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('aborted image delivery does not publish a resource', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-image-resource-'));
  const images = createFileResourceRuntime(base, directory);
  const controller = new AbortController();
  const context = { connectionId: 'cancelled', signal: controller.signal };
  try {
    await images.runtime.describe(context);
    controller.abort();
    await assert.rejects(images.runtime.call('capture', {}, context), /abort/i);
  } finally {
    images.close();
    await rm(directory, { recursive: true, force: true });
  }
});

for (const change of ['replace bytes', 'replace with symlink']) {
  test(
    'resource reads reject image artifact tampering: ' + change,
    async () => {
      const directory = await mkdtemp(
        join(tmpdir(), 'crystal-image-resource-'),
      );
      const images = createFileResourceRuntime(base, directory);
      const context = { connectionId: 'tamper', signal };
      try {
        // An initial catalog can skip describe; the first call still opens its owner.
        const result = await images.runtime.call('capture', {}, context);
        const pathText = result.content.find((item) => item.type === 'text');
        const link = result.content.find(
          (item) => item.type === 'resource_link',
        );
        assert.ok(pathText?.type === 'text' && link?.type === 'resource_link');
        const path = pathText.text.slice('Image file: '.length);
        if (change === 'replace bytes') {
          await writeFile(
            path,
            Buffer.alloc(Buffer.from(image.data, 'base64').length, 0),
          );
        } else {
          const secret = join(directory, 'private-secret');
          await writeFile(secret, 'private secret');
          await rm(path);
          await symlink(secret, path);
        }
        assert.ok(images.runtime.readResource);
        await assert.rejects(
          images.runtime.readResource(link.uri, context),
          /unavailable/,
        );
      } finally {
        images.close();
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
}

test('a single result cannot evict its own image resource links', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-image-resource-'));
  const images = createFileResourceRuntime(
    {
      ...base,
      async call() {
        return { content: Array.from({ length: 129 }, () => image) };
      },
    },
    directory,
  );
  try {
    await assert.rejects(
      images.runtime.call('capture', {}, { connectionId: 'too-many', signal }),
      /resource limit/,
    );
  } finally {
    images.close();
    await rm(directory, { recursive: true, force: true });
  }
});
