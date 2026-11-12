import { afterEach, describe, expect, it } from 'vitest';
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
  source: 'half4 main(float2 p) { return half4(1); }',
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
  it('channel pushes each definition once and re-pushes all after restore', () => {
    const programs = registry([WAVE, GLOW]);
    const t = setup(programs);
    const dispose = t.channel.install();
    disposers.push(dispose);

    // Registry order is by id: glow, then wave.
    expect(t.calls).toEqual([
      {
        kind: 'register',
        wireId: t.ids.programIdFor('glow'),
        bytes: [...encodeProgramDefinition(GLOW, t.ids.programIdFor('glow'))],
      },
      {
        kind: 'register',
        wireId: t.ids.programIdFor('wave'),
        bytes: [...encodeProgramDefinition(WAVE, t.ids.programIdFor('wave'))],
      },
    ]);

    // A rebind on the same document (page switch) finds both resident.
    dispose();
    disposers.push(t.channel.install());
    expect(t.calls).toHaveLength(2);

    // The context was lost and restored: the core holds nothing any more.
    t.calls.length = 0;
    t.channel.pushAll();
    expect(t.calls.map((c) => [c.kind, c.wireId])).toEqual([
      ['register', t.ids.programIdFor('glow')],
      ['register', t.ids.programIdFor('wave')],
    ]);
  });

  it('re-pushes a changed definition under the same wire id, once', () => {
    const programs = registry([WAVE]);
    const t = setup(programs);
    disposers.push(t.channel.install());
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
        wireId: t.ids.programIdFor('wave'),
        bytes: [...encodeProgramDefinition(edited, t.ids.programIdFor('wave'))],
      },
    ]);
    expect(t.pushes()).toBeGreaterThan(pushesBefore);

    // A rename changes no byte render-core sees: nothing is pushed.
    t.calls.length = 0;
    programs.upsert({ ...edited, name: 'Renamed' });
    expect(t.calls).toEqual([]);
  });

  it('channel unregisters removed definitions', () => {
    const programs = registry([WAVE, GLOW]);
    const t = setup(programs);
    disposers.push(t.channel.install());
    t.calls.length = 0;

    programs.remove('wave');
    expect(t.calls).toEqual([
      { kind: 'unregister', wireId: t.ids.programIdFor('wave') },
    ]);

    // Restoring after a removal never names the removed id again.
    t.calls.length = 0;
    t.channel.pushAll();
    expect(t.calls.map((c) => [c.kind, c.wireId])).toEqual([
      ['register', t.ids.programIdFor('glow')],
    ]);
  });

  it('a document switch re-pushes the new document and unregisters what it lacks', () => {
    const first = registry([WAVE, GLOW]);
    const t = setup(first);
    const disposeFirst = t.channel.install();
    const waveId = t.ids.programIdFor('wave');
    const glowId = t.ids.programIdFor('glow');

    // Another document: its "wave" is a different program, and it has no "glow".
    const otherWave: ProgramDefinition = {
      ...WAVE,
      source: 'half4 main(float2 p) { return half4(0, 0, 1, 1); }',
    };
    const second = registry([otherWave]);
    disposeFirst();
    t.calls.length = 0;
    t.setSource(second);
    disposers.push(t.channel.install());

    expect(t.calls).toEqual([
      {
        kind: 'register',
        wireId: waveId,
        bytes: [...encodeProgramDefinition(otherWave, waveId)],
      },
      { kind: 'unregister', wireId: glowId },
    ]);

    // The previous document's registry no longer reaches the core.
    t.calls.length = 0;
    first.upsert({ ...GLOW, bleed: 4 });
    expect(t.calls).toEqual([]);
  });

  it('a document without programs unregisters everything the core holds', () => {
    const t = setup(registry([WAVE]));
    const dispose = t.channel.install();
    dispose();
    t.calls.length = 0;
    t.setSource(null);
    disposers.push(t.channel.install());
    expect(t.calls).toEqual([
      { kind: 'unregister', wireId: t.ids.programIdFor('wave') },
    ]);
  });

  it('a replaced core starts with nothing resident', () => {
    const programs = registry([WAVE]);
    const t = setup(programs);
    disposers.push(t.channel.install());
    const next = programCore();
    t.setCore(next.core);
    programs.upsert({ ...WAVE, name: 'Other name' });
    // Unchanged bytes for the OLD core — but the new core has never seen it.
    expect(next.calls.map((c) => c.kind)).toEqual(['register']);
  });

  it('a host without program registration draws no programs and does not throw', () => {
    const programs = registry([WAVE]);
    const ids = new WireProgramIds();
    const channel = createProgramPushChannel({
      getCore: () => ({}) as RenderCoreHost,
      getSource: () => programs,
      ids,
    });
    disposers.push(() => channel.dispose());
    expect(() => {
      disposers.push(channel.install());
      programs.upsert({ ...WAVE, source: 's' });
      programs.remove('wave');
      channel.pushAll();
    }).not.toThrow();
  });

  it('dispose detaches the document listener', () => {
    const programs = registry([WAVE]);
    const t = setup(programs);
    t.channel.install();
    t.channel.dispose();
    t.calls.length = 0;
    programs.upsert({ ...WAVE, source: 'x' });
    expect(t.calls).toEqual([]);
  });
});
