import { describe, expect, it, vi } from 'vitest';
import { createDesignRunGateway } from '../../../src/features/design-agent/transport/designRunGateway';
import type { DesignRunTransportV2 } from '../../../src/features/design-agent/transport/designRunGateway';

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of source) values.push(value);
  return values;
}

describe('DesignRunGatewayV2', () => {
  it('maps every frozen operation one-for-one and forwards cancellation', async () => {
    const signal = new AbortController().signal;
    const transport = {
      prepareSteer: vi.fn(
        async () =>
          ({ intentRevisionId: 'steered', intentHash: 'hash' }) as never,
      ),
      prepareEvidenceUpload: vi.fn(async () => ({ grantId: 'grant' }) as never),
      completeEvidenceUpload: vi.fn(
        async () => ({ evidenceId: 'evidence' }) as never,
      ),
      locateResumable: vi.fn(
        async () => ({ kind: 'NONE', schemaVersion: 1 }) as never,
      ),
      start: vi.fn(async () => ({ runId: 'run' }) as never),
      command: vi.fn(async () => ({ accepted: true }) as never),
      snapshot: vi.fn(async () => ({ runId: 'run' }) as never),
      acknowledge: vi.fn(async () => ({ acknowledgedSequence: 1 }) as never),
      readCheckpointObservations: vi.fn(async () => []),
      completeCheckpointObservation: vi.fn(async () => ({
        status: 'UNAVAILABLE' as const,
        reason: 'CAPTURE_TIMEOUT' as const,
      })),
      readCheckpoint: vi.fn(async () => ({ schemaVersion: 1 }) as never),
      readRunArtifact: vi.fn(async () => ({ schemaVersion: 1 }) as never),
      readStartPolicy: vi.fn(async () => ({ schemaVersion: 1 }) as never),
      events: vi.fn(async () =>
        (async function* () {
          yield { eventId: 'event-1' } as never;
        })(),
      ),
    } satisfies DesignRunTransportV2;
    const gateway = createDesignRunGateway(transport);
    const inputs = {
      readCheckpointObservations: { runId: 'run' },
      completeCheckpointObservation: {
        runId: 'run',
        artifactId: 'obs',
        result: { status: 'UNAVAILABLE', reason: 'CAPTURE_TIMEOUT' },
      },
      prepareSteer: { runId: 'run', userText: 'changed', expectedFences: {} },
      prepareEvidenceUpload: { schemaVersion: 1, requestId: 'request' },
      completeEvidenceUpload: { schemaVersion: 1, grantId: 'grant' },
      locateResumable: { schemaVersion: 1, workspaceId: 'workspace' },
      start: { schemaVersion: 1, requestId: 'request' },
      command: { schemaVersion: 1, runId: 'run' },
      snapshot: { schemaVersion: 1, runId: 'run' },
      acknowledge: { schemaVersion: 1, runId: 'run' },
      readCheckpoint: { schemaVersion: 1, runId: 'run' },
      readRunArtifact: {
        schemaVersion: 1,
        runId: 'run',
        artifactId: 'artifact',
      },
      readStartPolicy: { schemaVersion: 1, workspaceId: 'workspace' },
      events: { schemaVersion: 1, runId: 'run', afterSequence: 0 },
    } as const;

    await gateway.readCheckpointObservations!('run', signal);
    await gateway.completeCheckpointObservation!(
      inputs.completeCheckpointObservation as never,
      signal,
    );
    await gateway.prepareEvidenceUpload(
      inputs.prepareEvidenceUpload as never,
      signal,
    );
    await gateway.completeEvidenceUpload(
      inputs.completeEvidenceUpload as never,
      signal,
    );
    await gateway.locateResumable(inputs.locateResumable as never, signal);
    await gateway.prepareSteer!(inputs.prepareSteer as never, signal);
    await gateway.start(inputs.start as never, signal);
    await gateway.command(inputs.command as never, signal);
    await gateway.snapshot(inputs.snapshot as never, signal);
    await gateway.acknowledge(inputs.acknowledge as never, signal);
    await gateway.readCheckpoint(inputs.readCheckpoint as never, signal);
    await gateway.readRunArtifact(inputs.readRunArtifact as never, signal);
    await gateway.readStartPolicy(inputs.readStartPolicy as never, signal);
    await expect(
      collect(gateway.events(inputs.events as never, signal)),
    ).resolves.toEqual([{ eventId: 'event-1' }]);

    for (const [operation, input] of Object.entries(inputs)) {
      expect(
        transport[operation as keyof DesignRunTransportV2],
      ).toHaveBeenCalledWith(input, { signal });
    }
    expect(Object.keys(gateway).sort()).toEqual(Object.keys(inputs).sort());
  });

  it('closes the underlying event iterator when the consumer leaves', async () => {
    const close = vi.fn(async () => ({
      done: true as const,
      value: undefined,
    }));
    const events = {
      [Symbol.asyncIterator]() {
        return {
          next: vi.fn(async () => ({
            done: false as const,
            value: {} as never,
          })),
          return: close,
        };
      },
    };
    const transport = {
      prepareEvidenceUpload: vi.fn(),
      completeEvidenceUpload: vi.fn(),
      locateResumable: vi.fn(),
      start: vi.fn(),
      command: vi.fn(),
      snapshot: vi.fn(),
      acknowledge: vi.fn(),
      readCheckpoint: vi.fn(),
      readRunArtifact: vi.fn(),
      readStartPolicy: vi.fn(),
      events: vi.fn(async () => events),
    } as unknown as DesignRunTransportV2;

    for await (const _event of createDesignRunGateway(transport).events(
      {} as never,
      new AbortController().signal,
    )) {
      break;
    }

    expect(close).toHaveBeenCalledOnce();
  });
});
