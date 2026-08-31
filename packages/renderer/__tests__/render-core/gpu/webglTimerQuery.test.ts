// packages/renderer/__tests__/render-core/gpu/webglTimerQuery.test.ts
import { describe, expect, it } from 'vitest';
import {
  TIMER_QUERY_EXTENSION,
  consumeDisjoint,
  resolveTimerQueryExtension,
  type TimerQueryContext,
} from '../../../src/render-core/gpu/webglTimerQuery';
import {
  FakeTimerQueryContext,
  GPU_DISJOINT_EXT,
  TIME_ELAPSED_EXT,
} from './_fakeTimerQueryContext';

describe('resolveTimerQueryExtension', () => {
  it('resolves the extension constants off the extension object', () => {
    const ext = resolveTimerQueryExtension(new FakeTimerQueryContext());

    expect(ext).toEqual({
      timeElapsed: TIME_ELAPSED_EXT,
      gpuDisjoint: GPU_DISJOINT_EXT,
    });
  });

  it('is null where the browser does not expose it', () => {
    expect(
      resolveTimerQueryExtension(
        new FakeTimerQueryContext({ extension: false }),
      ),
    ).toBeNull();
  });

  it('falls back to the spec constants when the object omits them', () => {
    const bare = {
      ...new FakeTimerQueryContext(),
      getExtension: (name: string) =>
        name === TIMER_QUERY_EXTENSION ? {} : null,
    } as unknown as TimerQueryContext;

    expect(resolveTimerQueryExtension(bare)).toEqual({
      timeElapsed: TIME_ELAPSED_EXT,
      gpuDisjoint: GPU_DISJOINT_EXT,
    });
  });

  it('is null when the context throws asking for it', () => {
    const hostile = {
      getExtension: () => {
        throw new Error('no');
      },
    } as unknown as TimerQueryContext;

    expect(resolveTimerQueryExtension(hostile)).toBeNull();
  });
});

describe('consumeDisjoint', () => {
  it('reports and then clears the flag', () => {
    const gl = new FakeTimerQueryContext();
    const ext = resolveTimerQueryExtension(gl)!;

    gl.raiseDisjoint();

    expect(consumeDisjoint(gl, ext)).toBe(true);
    expect(consumeDisjoint(gl, ext)).toBe(false);
  });
});
