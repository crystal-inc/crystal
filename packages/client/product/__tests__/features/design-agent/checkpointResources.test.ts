import { it, expect, vi } from 'vitest';
import { createGatewayCheckpointResourcePreparer } from '../../../src/features/design-agent/checkpoints/checkpointResources';
it('disposes an empty immutable resource lease twice', async () => {
  const lease = await createGatewayCheckpointResourcePreparer({
    readRunArtifact: vi.fn(),
  }).prepare([], {
    signal: new AbortController().signal,
    runId: 'r',
    checkpointId: 'c',
    artifactId: 'a',
  });
  expect(() => {
    lease.dispose();
    lease.dispose();
  }).not.toThrow();
  expect(lease.resources).toEqual([]);
});

it('fetches at most four resources concurrently and retains input order', async () => {
  const releases = new Map<string, () => void>();
  let inFlight = 0,
    maximumInFlight = 0;
  const readRunArtifact = vi.fn(async (input: { artifactId: string }) => {
    inFlight += 1;
    maximumInFlight = Math.max(maximumInFlight, inFlight);
    try {
      await new Promise<void>((resolve) => {
        releases.set(input.artifactId, resolve);
      });
      return { body: btoa('image'), mediaType: 'image/png' };
    } finally {
      inFlight -= 1;
    }
  });
  const resources = Array.from({ length: 6 }, (_, i) => ({
    resourceId: `r${i}`,
    contentHash: 'sha256:' + 'a'.repeat(64),
    mediaType: 'image/png',
    byteLength: 5,
  }));
  const pending = createGatewayCheckpointResourcePreparer({
    readRunArtifact,
  } as unknown as Parameters<
    typeof createGatewayCheckpointResourcePreparer
  >[0]).prepare(resources, {
    signal: new AbortController().signal,
    runId: 'r',
    checkpointId: 'c',
    artifactId: 'a',
  });
  await vi.waitFor(() => expect(releases.size).toBe(4));
  for (const release of [...releases.values()].reverse()) release();
  await vi.waitFor(() => expect(releases.size).toBe(6));
  releases.get('r5')!();
  releases.get('r4')!();
  const result = await pending;
  expect(maximumInFlight).toBe(4);
  expect(result.resources.map((resource) => resource.resourceId)).toEqual(
    resources.map((resource) => resource.resourceId),
  );
  expect(
    new Set(result.resources.map((resource) => resource.contentHash)).size,
  ).toBe(1);
});

it('aborts sibling fetches after failure without publishing a partial lease', async () => {
  const signals: AbortSignal[] = [];
  let fail!: (error: Error) => void;
  let late!: (value: unknown) => void;
  const readRunArtifact = vi.fn((_input: unknown, signal: AbortSignal) => {
    signals.push(signal);
    return new Promise((resolve, reject) => {
      if (signals.length === 1) fail = reject;
      else late = resolve;
    });
  });
  const resources = ['a', 'b'].map((resourceId) => ({
    resourceId,
    contentHash: 'sha256:' + 'a'.repeat(64),
    mediaType: 'image/png',
    byteLength: 1,
  }));
  const pending = createGatewayCheckpointResourcePreparer({
    readRunArtifact,
  } as unknown as Parameters<
    typeof createGatewayCheckpointResourcePreparer
  >[0]).prepare(resources, {
    signal: new AbortController().signal,
    runId: 'r',
    checkpointId: 'c',
    artifactId: 'a',
  });
  const failure = Error('fetch failed');
  const rejected = expect(pending).rejects.toBe(failure);
  fail(failure);
  await rejected;
  expect(signals[1]!.aborted).toBe(true);
  late({ body: btoa('x'), mediaType: 'image/png' });
});
