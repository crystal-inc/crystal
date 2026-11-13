import { describe, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createScenePrograms,
  MAX_PROGRAM_NOT_DRAWN_REASON,
  parseProgramNotDrawn,
  programNotDrawn,
  programNotDrawnDiagnostic,
  programRenderDiagnostics,
  parseProgramRenderDiagnostic,
} from '../../../src/render-core/channels/scenePrograms';
import { encodeProgramDefinition } from '../../../src/render-core/channels/programDefinitionCodec';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { applyDeltaV2ToPool, DecodedPoolV2 } from '../delta/_deltaDecodeV2';

const GLOW: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source:
    'uniform shader content; half4 main(float2 p) { return content.eval(p); }',
  inputs: [],
  bleed: 4,
};
const WAVE: ProgramDefinition = {
  id: 'wave',
  name: 'Wave',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [],
};

describe('scenePrograms', () => {
  it('bounds painter warnings separately from confirmed missing programs', () => {
    const programs = createScenePrograms([WAVE]);
    const warnings = programRenderDiagnostics(
      programs.registrations,
      Array.from({ length: 80 }, () => ({
        wireId: 1,
        message: 'x'.repeat(1000),
      })),
    );
    expect(warnings).toHaveLength(64);
    expect(parseProgramRenderDiagnostic(warnings[0]!.feature)).toEqual({
      programId: 'wave',
      reason: 'x'.repeat(500),
    });
    expect(parseProgramNotDrawn(warnings[0]!.feature)).toBeNull();
    expect(
      programRenderDiagnostics(programs.registrations, [
        { wireId: 999, message: 'another session' },
      ]),
    ).toEqual([]);
    programs.dispose();
  });
  it('registers every definition under the number the scene delta names', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        fills: {
          fills: [
            {
              paint: { type: 'program', programId: 'wave', inputs: {} },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
    );
    const programs = createScenePrograms([GLOW, WAVE]);
    const serializer = new DeltaSerializerV2(
      graph,
      new LocalScene(graph),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      programs.serializer,
    );
    const registered = programs.registrations.map(({ payload }) => [
      ...payload,
    ]);

    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const fill = pool
      .sortedIds()
      .map((id) => pool.get(id)!)
      .find((s) => s.fills.length > 0)!.fills[0] as {
      visible: boolean;
      paint: { program: { wireId: number } };
    };
    expect(fill.visible).toBe(true);
    const wireId = fill.paint.program.wireId;
    expect(registered).toContainEqual([
      ...encodeProgramDefinition(WAVE, wireId),
    ]);
    expect(registered).toHaveLength(2);
    expect(programs.registrations.map(({ programId }) => programId)).toEqual([
      'glow',
      'wave',
    ]);

    serializer.dispose();
    programs.dispose();
  });

  it('states a refused program with a trimmed, bounded reason and a fallback', () => {
    expect(programNotDrawn('wave', ' error: oops ')).toEqual({
      programId: 'wave',
      reason: 'error: oops',
    });
    expect(programNotDrawn('wave', '  ')).toEqual({
      programId: 'wave',
      reason: 'render-core refused the definition',
    });
    expect(programNotDrawn('wave', 'e'.repeat(2_000)).reason).toHaveLength(
      MAX_PROGRAM_NOT_DRAWN_REASON,
    );
  });

  it('names a refused program and why in one bounded candidate diagnostic', () => {
    const diagnostic = programNotDrawnDiagnostic(
      'wave',
      ' error: unknown identifier ',
    );
    expect(diagnostic.kind).toBe('lossy-rendering');
    expect(diagnostic.nodeId).toBeNull();
    expect(parseProgramNotDrawn(diagnostic.feature)).toEqual({
      programId: 'wave',
      reason: 'error: unknown identifier',
    });
    expect(
      parseProgramNotDrawn(programNotDrawnDiagnostic('wave', '   ').feature),
    ).toEqual({
      programId: 'wave',
      reason: 'render-core refused the definition',
    });
    const long = parseProgramNotDrawn(
      programNotDrawnDiagnostic('wave', 'e'.repeat(2_000)).feature,
    );
    expect(long!.reason).toHaveLength(MAX_PROGRAM_NOT_DRAWN_REASON);
  });

  it('round-trips ids and reasons holding colons and quotes', () => {
    for (const [programId, reason] of [
      ['a:b', "error: unknown identifier 'x': at 1:4"],
      ['say "hi"', 'reason with "quotes" and \\ backslash'],
      [':', ':'],
      ['program-not-drawn:wave', '{"programId":"evil"}'],
    ] as const) {
      expect(
        parseProgramNotDrawn(
          programNotDrawnDiagnostic(programId, reason).feature,
        ),
      ).toEqual({ programId, reason });
    }
  });

  it('answers null for a feature that is not program-not-drawn', () => {
    for (const feature of [
      'missing-resource:image:x',
      'program-not-drawn',
      'program-not-drawn:',
      'program-not-drawn:wave:reason',
      'program-not-drawn:{"programId":1,"reason":"x"}',
      'program-not-drawn:{"programId":"a"}',
      'program-not-drawn:{"programId":"a","reason":"x","extra":1}',
      'program-not-drawn:["a","x"]',
      'program-not-drawn:null',
    ]) {
      expect(parseProgramNotDrawn(feature)).toBeNull();
    }
  });
});
