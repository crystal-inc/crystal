import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { ProgramDefinition } from '@repo/paint';
import { YjsProgramRegistry } from '@repo/engine/programs';
import { createProgramPushChannel } from '../../../src/render-core/channels/programPushChannel';
import { encodeProgramDefinition } from '../../../src/render-core/channels/programDefinitionCodec';
import { WireProgramIds } from '../../../src/render-core/delta/wireProgramIds';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';

const WAVE: ProgramDefinition = {
  id: 'wave',
  name: 'Wave',
  role: 'fill',
  source:
    'uniform float speed; half4 main(float2 p) { return half4(sin(time * speed)); }',
  inputs: [
    {
      name: 'speed',
      label: 'Speed',
      type: 'number',
      min: 0,
      max: 10,
      default: 1,
    },
  ],
};
const GLOW: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source:
    'uniform shader content; half4 main(float2 p) { return content.eval(p); }',
  inputs: [],
  bleed: 8,
};

/** What holds each still: its speed at 0, or nothing at all. */
const SPEED = 0b01;
const NO_CLOCK = 0;

type ProgramCall =
  | { kind: 'register'; wireId: number; bytes: number[] }
  | { kind: 'unregister'; wireId: number };

/** A render-core stand-in that records program registrations. */
function programCore(): { core: RenderCoreHost; calls: ProgramCall[] } {
  const calls: ProgramCall[] = [];
  const core = {
    registerProgram: (bytes: Uint8Array) => {
      calls.push({
        kind: 'register',
        wireId: new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true),
        bytes: [...bytes],
      });
    },
    unregisterProgram: (wireId: number) =>
      calls.push({ kind: 'unregister', wireId }),
  } as unknown as RenderCoreHost;
  return { core, calls };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length > 0) disposers.pop()!();
});

function registry(defs: readonly ProgramDefinition[]): YjsProgramRegistry {
  const ydoc = new Y.Doc();
  const programs = new YjsProgramRegistry(
    ydoc,
    ydoc.getMap('programs'),
    'test',
  );
  for (const def of defs) programs.upsert(def);
  disposers.push(() => programs.destroy());
  return programs;
}

function trackUnsubscribe(programs: YjsProgramRegistry) {
  const subscribe = programs.subscribe.bind(programs);
  const stopped = vi.fn();
  vi.spyOn(programs, 'subscribe').mockImplementation((listener) => {
    const stop = subscribe(listener);
    return () => {
      stop();
      stopped();
    };
  });
  return stopped;
}

function setup(initial: YjsProgramRegistry | null) {
  const { core, calls } = programCore();
  const ids = new WireProgramIds();
  let source: YjsProgramRegistry | null = initial;
  let currentCore: RenderCoreHost | null = core;
  let pushes = 0;
  const channel = createProgramPushChannel({
    getCore: () => currentCore,
    getSource: () => source,
    ids,
    onPushed: () => pushes++,
  });
  disposers.push(() => channel.dispose());
  return {
    channel,
    calls,
    ids,
    core,
    setSource: (next: YjsProgramRegistry | null) => (source = next),
    setCore: (next: RenderCoreHost | null) => (currentCore = next),
    pushes: () => pushes,
  };
}

describe('programPushChannel', () => {
  it('keeps exact ordered definitions across rebind, edits, removal and context restore', () => {
    const programs = registry([WAVE, GLOW]);
    const t = setup(programs);
    const detach = t.channel.install();
    const wireId = t.ids.programIdFor('wave');
    const glowId = t.ids.programIdFor('glow');
    const glow = {
      kind: 'register',
      wireId: glowId,
      bytes: [...encodeProgramDefinition(GLOW, glowId, [NO_CLOCK])],
    };
    const initial = [
      glow,
      {
        kind: 'register',
        wireId,
        bytes: [...encodeProgramDefinition(WAVE, wireId, [SPEED])],
      },
    ];
    expect(t.calls).toEqual(initial);

    detach();
    disposers.push(t.channel.install());
    expect(t.calls).toEqual(initial);

    t.calls.length = 0;
    t.channel.pushAll();
    expect(t.calls).toEqual(initial);

    t.calls.length = 0;
    const pushesBefore = t.pushes();
    const edited = {
      ...WAVE,
      source: 'half4 main(float2 p) { return half4(0.5); }',
    };
    programs.upsert(edited);
    expect(t.calls).toEqual([
      {
        kind: 'register',
        wireId,
        bytes: [...encodeProgramDefinition(edited, wireId, [NO_CLOCK])],
      },
    ]);
    expect(t.pushes()).toBe(pushesBefore + 1);

    t.calls.length = 0;
    programs.upsert({ ...edited, name: 'Renamed' });
    expect(t.calls).toEqual([]);

    // Whatever the speed, a state pass goes on.
    const pass = { source: 'half4 main(float2 p) { return half4(0); }' };
    const stateful = { ...WAVE, pass: { ...pass, resolutionScale: 1 } };
    programs.upsert(stateful);
    expect(t.calls).toEqual([
      {
        kind: 'register',
        wireId,
        bytes: [...encodeProgramDefinition(stateful, wireId)],
      },
    ]);

    t.calls.length = 0;
    programs.remove('wave');
    expect(t.calls).toEqual([{ kind: 'unregister', wireId }]);

    t.calls.length = 0;
    t.channel.pushAll();
    expect(t.calls).toEqual([glow]);
  });

  it('replaces document-specific bytes and unregisters the remaining wire IDs when disconnected', () => {
    const first = registry([WAVE, GLOW]);
    const firstStopped = trackUnsubscribe(first);
    const t = setup(first);
    const detachFirst = t.channel.install();
    const waveId = t.ids.programIdFor('wave');
    const glowId = t.ids.programIdFor('glow');
    const otherWave: ProgramDefinition = {
      ...WAVE,
      source: 'half4 main(float2 p) { return half4(0, 0, 1, 1); }',
    };
    const second = registry([otherWave]);
    const secondStopped = trackUnsubscribe(second);

    detachFirst();
    expect(firstStopped).toHaveBeenCalledOnce();
    t.calls.length = 0;
    t.setSource(second);
    const detachSecond = t.channel.install();
    expect(t.calls).toEqual([
      {
        kind: 'register',
        wireId: waveId,
        bytes: [...encodeProgramDefinition(otherWave, waveId, [NO_CLOCK])],
      },
      { kind: 'unregister', wireId: glowId },
    ]);

    t.calls.length = 0;
    first.upsert({ ...GLOW, bleed: 4 });
    expect(t.calls).toEqual([]);

    detachSecond();
    expect(secondStopped).toHaveBeenCalledOnce();
    t.setSource(null);
    disposers.push(t.channel.install());
    expect(t.calls).toEqual([{ kind: 'unregister', wireId: waveId }]);
    t.calls.length = 0;
    second.upsert({ ...otherWave, source: 's' });
    expect(t.calls).toEqual([]);
  });

  it('starts fresh on a replacement host, detaches on dispose and tolerates a cold unsupported host', () => {
    const programs = registry([WAVE]);
    const stopped = trackUnsubscribe(programs);
    const t = setup(programs);
    t.channel.install();
    const wireId = t.ids.programIdFor('wave');
    const next = programCore();
    t.setCore(next.core);
    // The edit leaves the bytes unchanged, so registration can only come from
    // observing the new host identity.
    programs.upsert({ ...WAVE, name: 'Other name' });
    expect(next.calls).toEqual([
      {
        kind: 'register',
        wireId,
        bytes: [...encodeProgramDefinition(WAVE, wireId, [SPEED])],
      },
    ]);

    t.channel.dispose();
    expect(stopped).toHaveBeenCalledOnce();
    next.calls.length = 0;
    programs.upsert({ ...WAVE, source: 'x' });
    expect(next.calls).toEqual([]);

    const unsupportedPrograms = registry([WAVE]);
    const unsupportedCore = {} as RenderCoreHost;
    const unsupported = createProgramPushChannel({
      getCore: () => unsupportedCore,
      getSource: () => unsupportedPrograms,
      ids: new WireProgramIds(),
    });
    disposers.push(() => unsupported.dispose());
    expect(() => {
      disposers.push(unsupported.install());
      unsupportedPrograms.upsert({ ...WAVE, source: 's' });
      unsupportedPrograms.remove('wave');
      unsupported.pushAll();
    }).not.toThrow();
  });
});
