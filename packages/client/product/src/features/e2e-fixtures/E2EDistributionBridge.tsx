import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { z } from 'zod';
import {
  WorkspaceDoc,
  createLocalWorkspaceCatalog,
  parseWorkspaceRef,
  type WorkspaceRef,
  type WorkspaceId,
  type ProjectId,
} from '@repo/workspace';
import { createImportedWorkspace } from '@repo/workspace/operations';
import { atomicWithBinaryResources } from '@repo/workspace';
import {
  createNode,
  setPlainTextOnYFragment,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { getAllRegistered } from '@repo/renderer';
import {
  fromWorkspace,
  collectAssets,
  pack,
  print,
  unpack,
  parse,
} from '@repo/crystal-format';
import type { ProductServices } from '@/composition';
import { useProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import { useNavigation } from '@/navigation/RouterProvider';
import { getClientHost } from '@/platform';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import { getWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import type { OpenedWorkspace } from '@/features/workspace-runtime/types';
import {
  inspectLegacyLocalLibrary,
  digestBytes,
} from '@/features/local-library-migration/migrationManifest';
const schema = z
  .object({
    action: z.enum([
      'create',
      'edit',
      'read',
      'retry',
      'reopen',
      'resources',
      'metrics',
      'preview-export',
      'prepare-legacy',
      'legacy-unchanged',
      'close',
      'cloud-proof',
      'render-resources',
    ]),
    reference: z.unknown().optional(),
    title: z.string().max(100000).optional(),
    image: z
      .string()
      .max(1024 * 1024)
      .optional(),
    revision: z.string().optional(),
    workspaceId: z.string().optional(),
    diagnostic: z.boolean().optional(),
  })
  .strict();
type Command = z.infer<typeof schema>;
async function hashes(doc: WorkspaceDoc) {
  const values: string[] = [];
  for (const font of doc.getFonts())
    values.push(`font:${font.id}:${await digestBytes(font.bytes)}`);
  for (const [id, bytes] of doc.ydoc.getMap<Uint8Array>('images'))
    values.push(`image:${id}:${await digestBytes(bytes)}`);
  return values.sort();
}
async function addResources(doc: WorkspaceDoc, image: string) {
  await bootstrapBundledFonts();
  const face = getAllRegistered().find(
    (font) => font.family === 'Inter' && font.weight === 400 && !font.italic,
  );
  if (!face) throw Error('The bundled real font is unavailable');
  const bytes = Uint8Array.from(atob(image), (character) =>
    character.charCodeAt(0),
  );
  const text = createNode(
    'text',
    { transform: { x: 100, y: 150, width: 300, height: 80, rotation: 0 } },
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Inter',
      },
      content: { textContent: 'Zażółć gęślą jaźń العربية' },
    },
  );
  const picture = createNode('image', {
    image: { src: 'distribution-image', fit: 'fill' },
    transform: { x: 100, y: 50, width: 64, height: 64, rotation: 0 },
  });
  await atomicWithBinaryResources(
    doc,
    'Real offline resources',
    {
      images: [{ id: 'distribution-image', bytes }],
      fonts: [
        {
          id: 'distribution-font',
          family: face.family,
          weight: face.weight,
          italic: face.italic,
          bytes: new Uint8Array(face.buffer),
          axes: face.defaultAxes,
          bundled: true,
        },
      ],
    },
    () => {
      const graph = doc.getPages()[0]!.sceneGraph;
      graph.addNode(picture);
      graph.addNode(text);
    },
  );
  await doc.flushPersistence();
}
export function E2EDistributionBridge({
  services,
}: {
  services: ProductServices;
}) {
  const { session } = useAuthServices();
  const context = useProductRuntimeContext(),
    transitions = useOptionalAuthTransitions(),
    navigation = useNavigation();
  const input = useRef<HTMLInputElement>(null);
  const [owners] = useState(() => new Map<string, OpenedWorkspace>());
  const [status, setStatus] = useState<unknown>({ id: 0, state: 'idle' });
  const requestId = useRef(0),
    running = useRef(false);
  const accountId =
    context.kind === 'online' ? context.access.userId : context.accountId;
  const close = async () => {
    for (const [key, opened] of owners) {
      await opened.close();
      owners.delete(key);
    }
  };
  useMountEffect(() => () => {
    if (transitions) transitions.retain(close);
    else void close().catch(() => {});
  });
  const documents = services.documents;
  const own = async (reference: unknown) => {
    if (!documents) throw Error('Application document service missing');
    const ref = parseWorkspaceRef(reference);
    if (ref.origin.kind !== 'local' || ref.origin.accountId !== accountId)
      throw Error('Wrong local test account');
    const key = JSON.stringify(ref);
    let opened = owners.get(key);
    if (!opened) {
      opened = await documents.open(ref, new AbortController().signal);
      owners.set(key, opened);
    }
    return opened;
  };
  const describe = async (opened: OpenedWorkspace) => {
    const ref = opened.ref;
    if (ref.origin.kind !== 'local') throw Error('Expected device file');
    const handle = await getClientHost().localLibrary!.open(
      accountId,
      ref.origin.libraryId,
    );
    try {
      const loaded = await handle.journal.load(ref.workspaceId);
      const fontBodies = opened.doc.getFonts();
      return {
        reference: ref,
        title: opened.doc.getPages()[0]!.name,
        sequence: loaded.sequence,
        editable:
          getWorkspaceEditAuthority(opened.doc)?.getSnapshot().status ===
          'edit',
        resourceHashes: await hashes(opened.doc),
        resourcesComplete:
          !!opened.doc.getImage('distribution-image') &&
          fontBodies.some((font) => font.family === 'Inter'),
      };
    } finally {
      await handle.close();
    }
  };
  const perform = async (command: Command): Promise<unknown> => {
    if (command.action === 'cloud-proof') {
      if (
        context.kind !== 'online' ||
        context.access.edition !== 'full' ||
        !command.workspaceId
      )
        throw Error('Full cloud context required');
      const proof = await session.getRequestAuthorization();
      const read = async (path: string) => {
        const response = await fetch(`${env.VITE_API_URL}${path}`, {
          headers: proof.headers,
          credentials: proof.credentials,
          cache: 'no-store',
        });
        if (!response.ok)
          throw Error(`Canonical document HTTP ${response.status}`);
        return response;
      };
      const endpoint = new URL('/realtime/workspace', env.VITE_API_URL);
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(endpoint.href, [
        ...(await session.requireRealtimeProtocols()),
      ]);
      const frameSchema = z
        .object({
          kind: z.enum(['accepted', 'needsFullSnapshot', 'snapshotPointer']),
          documentId: z.string(),
          generation: z.number(),
          currentServerSeq: z.number().positive(),
          stateHash: z.string(),
          snapshotUpdateDigest: z.string(),
          sync: z.string().optional(),
          snapshot: z.string().optional(),
          url: z.string().optional(),
        })
        .passthrough();
      let update: Uint8Array, head: { headSeq: number; headStateHash: string };
      try {
        const frame = await new Promise<z.infer<typeof frameSchema>>(
          (resolve, reject) => {
            const timeout = setTimeout(() => {
              socket.close();
              reject(Error('Canonical snapshot timed out'));
            }, 15000);
            const fail = (error: unknown) => {
              clearTimeout(timeout);
              reject(error);
            };
            socket.onopen = () =>
              socket.send(
                JSON.stringify({
                  kind: 'hello',
                  documentId: command.workspaceId,
                  roomId: command.workspaceId,
                  stateVector: 'AA==',
                  cursor: null,
                }),
              );
            socket.onerror = () =>
              fail(Error('Canonical snapshot connection failed'));
            socket.onclose = () =>
              fail(Error('Canonical snapshot connection closed'));
            socket.onmessage = (event) => {
              try {
                const frame = frameSchema.parse(JSON.parse(String(event.data)));
                clearTimeout(timeout);
                resolve(frame);
              } catch (error) {
                fail(error);
              }
            };
          },
        );
        if (frame.documentId !== command.workspaceId)
          throw Error('Canonical snapshot identity changed');
        if (frame.kind === 'snapshotPointer') {
          const pointer = new URL(frame.url!, env.VITE_API_URL);
          if (
            pointer.origin !== new URL(env.VITE_API_URL).origin ||
            pointer.pathname !==
              `/rpc/documents/${encodeURIComponent(command.workspaceId)}/snapshot` ||
            pointer.username ||
            pointer.password ||
            pointer.hash
          )
            throw Error('Invalid canonical snapshot pointer');
          update = new Uint8Array(
            await (await read(pointer.pathname + pointer.search)).arrayBuffer(),
          );
        } else {
          const encoded =
            frame.kind === 'accepted' ? frame.sync : frame.snapshot;
          if (!encoded || encoded.length > 8 * 1024 * 1024)
            throw Error('Canonical snapshot unavailable');
          update = Uint8Array.from(atob(encoded), (character) =>
            character.charCodeAt(0),
          );
        }
        if (
          `sha256:${await digestBytes(update)}` !== frame.snapshotUpdateDigest
        )
          throw Error('Canonical snapshot digest mismatch');
        head = {
          headSeq: frame.currentServerSeq,
          headStateHash: frame.stateHash,
        };
      } finally {
        socket.close();
      }
      const copy = await WorkspaceDoc.createEphemeralFromSnapshot({
        workspaceId: command.workspaceId,
        update,
        revision: head.headStateHash,
      });
      try {
        const names = copy
          .getPages()
          .flatMap((page) =>
            [...page.sceneGraph.getAllNodes().values()].map(
              (node) => node.name,
            ),
          );
        return {
          headSeq: head.headSeq,
          agentFrame:
            names.includes('Agent Hero') && names.includes('Agent Card')
              ? 'Agent Hero'
              : null,
        };
      } finally {
        await copy.destroy();
      }
    }
    const host = getClientHost().localLibrary;
    if (!host || !documents) throw Error('Native local library is unavailable');
    if (command.action === 'close') {
      await close();
      await documents.flush();
      return { closed: true };
    }
    if (command.action === 'create') {
      const handle = await host.open(accountId);
      const libraryId = handle.libraryId;
      await handle.close();
      const catalog = await services.workspaceCatalog.createWorkspaceCatalog(
        undefined,
        { kind: 'local', libraryId },
      );
      try {
        const team = (await catalog.getCurrentTeam())!;
        const project = (await catalog.listProjects(team.id))[0]!;
        const workspaceId = crypto.randomUUID();
        const native = await host.open(accountId, libraryId);
        try {
          const imported = await createImportedWorkspace(
            {
              workspaceId,
              workspaceName: 'Distribution test',
              namespace: native.storage,
              attemptId: crypto.randomUUID(),
              register: async () => {
                await catalog.createWorkspace({
                  id: workspaceId as WorkspaceId,
                  name: 'Distribution test',
                  location: {
                    kind: 'project',
                    teamId: team.id,
                    projectId: project.id,
                  },
                  actorId: (await catalog.getLocalIdentity()).userId,
                  at: Date.now(),
                });
              },
            },
            async (doc) => {
              doc.renamePage(doc.getPages()[0]!.id, 'Before edit');
            },
          );
          await imported.dispose();
        } finally {
          await native.close();
        }
        const reference: WorkspaceRef = {
          workspaceId,
          origin: { kind: 'local', accountId, libraryId },
        };
        navigation.navigate({ screen: 'editor', workspaceId, libraryId });
        return reference;
      } finally {
        await catalog.destroy();
      }
    }
    if (command.action === 'prepare-legacy') {
      const catalog = await createLocalWorkspaceCatalog({
        seedWorkspace: false,
      });
      let doc: WorkspaceDoc | undefined;
      try {
        const team = (await catalog.getCurrentTeam())!,
          project = (await catalog.listProjects(team.id))[0]!;
        const workspaceId = crypto.randomUUID();
        doc = await WorkspaceDoc.open({
          workspaceId,
          workspaceName: 'Legacy source',
        });
        await addResources(doc, command.image!);
        const resourceHashes = await hashes(doc);
        await doc.destroy();
        doc = undefined;
        await catalog.createWorkspace({
          id: workspaceId as WorkspaceId,
          name: 'Legacy source',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: project.id as ProjectId,
          },
          actorId: (await catalog.getLocalIdentity()).userId,
          at: Date.now(),
        });
        await catalog.destroy();
        const manifest = await inspectLegacyLocalLibrary();
        if (!manifest) throw Error('No source library');
        navigation.navigate({ screen: 'dashboard' });
        return { manifest, workspaceId, resourceHashes };
      } finally {
        await doc?.destroy();
        await catalog.destroy();
      }
    }
    if (command.action === 'legacy-unchanged') {
      return (await inspectLegacyLocalLibrary())?.revision === command.revision;
    }
    const opened = await own(command.reference),
      doc = opened.doc;
    if (command.action === 'edit') {
      doc.renamePage(doc.getPages()[0]!.id, command.title!);
      await doc.flushPersistence();
      return describe(opened);
    }
    if (command.action === 'read') return describe(opened);
    if (command.action === 'retry') {
      await doc.flushPersistence();
      return describe(opened);
    }
    if (command.action === 'resources') {
      await addResources(doc, command.image!);
      return describe(opened);
    }
    if (command.action === 'reopen') {
      await opened.close();
      owners.delete(JSON.stringify(opened.ref));
      navigation.navigate({
        screen: 'dashboard',
        libraryId:
          opened.ref.origin.kind === 'local'
            ? opened.ref.origin.libraryId
            : undefined,
      });
      return describe(await own(command.reference));
    }
    if (command.action === 'render-resources') {
      const renderer = services.workspacePreview.createRenderer();
      if (!renderer) throw Error('Native preview renderer unavailable');
      const started = performance.now();
      try {
        const asset = await renderer.render({
          snapshot: doc.captureSnapshot(),
          width: 960,
          height: 600,
          fillRatio: 0.8,
          maxScale: 1,
          background: '#ffffff',
        });
        const url = URL.createObjectURL(
          new Blob([Uint8Array.from(asset.bytes).buffer], {
            type: asset.mimeType,
          }),
        );
        try {
          const image = new Image();
          image.src = url;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw Error('Pixel verification unavailable');
          ctx.drawImage(image, 0, 0);
          const pixels = ctx.getImageData(
            0,
            0,
            canvas.width,
            canvas.height,
          ).data;
          let redPixels = 0,
            darkPixels = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i]! > 150 && pixels[i + 1]! < 90 && pixels[i + 2]! < 90)
              redPixels++;
            if (
              pixels[i]! < 100 &&
              pixels[i + 1]! < 100 &&
              pixels[i + 2]! < 100
            )
              darkPixels++;
          }
          if (!redPixels || !darkPixels)
            throw Error('The actual preview is missing image or text pixels');
          return {
            sha256: await digestBytes(asset.bytes),
            redPixels,
            darkPixels,
            renderMs: performance.now() - started,
          };
        } finally {
          URL.revokeObjectURL(url);
        }
      } finally {
        await renderer.destroy();
      }
    }
    if (command.action === 'metrics') {
      const graph = doc.getPages()[0]!.sceneGraph,
        text = [...graph.getAllNodes().values()].find(
          (node) => node.type === 'text',
        ),
        image = [...graph.getAllNodes().values()].find(
          (node) => node.type === 'image',
        );
      if (!text || !image)
        throw Error('Representative text and image resources are required');
      let peak = doc.getPersistenceSnapshot().pendingBytes;
      const stop = doc.subscribePersistence(() => {
        peak = Math.max(peak, doc.getPersistenceSnapshot().pendingBytes);
      });
      const timings: number[] = [],
        inputMs: number[] = [],
        paintOpportunityMs: number[] = [];
      let snapshots = 0;
      const capture = doc.captureSnapshot;
      doc.captureSnapshot = () => {
        snapshots++;
        return capture.call(doc);
      };
      const started = performance.now();
      const phase = (value: string) => {
        if (command.diagnostic)
          setStatus({ id: requestId.current, state: 'running', phase: value });
      };
      try {
        for (let index = 0; index < 20; index++) {
          phase(`edit-${index}`);
          const at = performance.now();
          const writing = runWorkspaceAction(
            doc,
            'Measured text and drag',
            () => {
              setPlainTextOnYFragment(
                text.components.text!.doc,
                `Zażółć gęślą jaźń العربية ${index}`,
              );
              graph.updateComponent(image.id, 'transform', {
                x: 100 + index,
                y: 50 + index,
              });
            },
          );
          inputMs.push(performance.now() - at);
          const paint = new Promise<void>((resolve) =>
            requestAnimationFrame(() => {
              paintOpportunityMs.push(performance.now() - at);
              resolve();
            }),
          );
          phase(`write-${index}`);
          await writing;
          phase(`flush-${index}`);
          await doc.flushPersistence();
          timings.push(performance.now() - at);
          phase(`paint-${index}`);
          await paint;
        }
        const at = performance.now(),
          bytes = doc.getImage('distribution-image')!;
        await atomicWithBinaryResources(
          doc,
          'Measured binary import',
          { images: [{ id: 'measured-image', bytes }], fonts: [] },
          () =>
            graph.addNode(
              createNode('image', {
                image: { src: 'measured-image', fit: 'fill' },
                transform: {
                  x: 400,
                  y: 50,
                  width: 64,
                  height: 64,
                  rotation: 0,
                },
              }),
            ),
        );
        await doc.flushPersistence();
        timings.push(performance.now() - at);
      } finally {
        stop();
        doc.captureSnapshot = capture;
      }
      return {
        ...(await describe(opened)),
        acknowledgementMs: timings,
        inputMs,
        paintOpportunityMs,
        pendingBytePeak: peak,
        elapsedMs: performance.now() - started,
        foregroundSnapshots: snapshots,
      };
    }
    if (command.action === 'preview-export') {
      const alias = await documents.open(
        opened.ref,
        new AbortController().signal,
      );
      const preview = await services.workspacePreview
        .createSource(documents)
        .open(opened.ref);
      const renderer = services.workspacePreview.createRenderer();
      try {
        await documents.assertCanExport(opened.ref);
        await doc.flushPersistence();
        const model = fromWorkspace(doc),
          assets = await collectAssets(doc, model),
          bytes = pack({
            text: print(model),
            images: assets.images,
            fonts: assets.fonts,
          });
        const container = unpack(bytes);
        if (!container.ok) throw Error('Invalid exported container');
        const parsed = parse(container.bundle.text, { mode: 'strict' });
        if (!parsed.ok) throw Error('Invalid exported design');
        if (!renderer) throw Error('Native preview renderer unavailable');
        const rendered = await renderer.render({
          snapshot: preview.doc.captureSnapshot(),
          width: 960,
          height: 600,
          fillRatio: 0.8,
          maxScale: 1,
          background: '#ffffff',
        });
        if (!rendered) throw Error('No rendered preview');
        return {
          allOrigins: [alias.ref.origin],
          roundTripTitle: parsed.doc.pages[0]!.name,
          previewRendered: true,
          byteLength: bytes.byteLength,
        };
      } finally {
        await renderer?.destroy();
        await preview.close();
        await alias.close();
      }
    }
    throw Error('Unknown distribution fixture action');
  };
  const run = () => {
    if (running.current) return;
    running.current = true;
    const id = ++requestId.current;
    setStatus({ id, state: 'running' });
    let command: Command;
    try {
      command = schema.parse(JSON.parse(input.current!.value));
      input.current!.value = '';
    } catch (error) {
      running.current = false;
      setStatus({ id, state: 'failed', error: String(error) });
      return;
    }
    void perform(command)
      .then(
        (value) => setStatus({ id, state: 'succeeded', value }),
        (error) =>
          setStatus({
            id,
            state: 'failed',
            error: error instanceof Error ? error.message : String(error),
          }),
      )
      .finally(() => {
        running.current = false;
      });
  };
  return (
    <div className='sr-only'>
      <input
        ref={input}
        aria-label='E2E distribution command'
        defaultValue=''
      />
      <button aria-label='Run E2E distribution command' onClick={run} />
      <input
        readOnly
        aria-label='E2E distribution status'
        value={JSON.stringify(status)}
      />
    </div>
  );
}
