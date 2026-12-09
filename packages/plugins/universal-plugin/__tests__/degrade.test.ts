import { describe, it, expect, vi } from 'vitest';
import { createUniversal } from '../src/frontends/universal/universal';
import { createPenpotBackend } from '../src/backends/penpot';
import { openPluginSession } from '../src/frontends/session/openPluginSession';
import type { SessionBackend } from '../src/frontends/session/types';
import type { FigmaSessionLike } from '../src/frontends/facade/figma/figmaFacade';
import { linearGradient } from '../src/paint';
import { nodeId, type Operation } from '../src/ir/operation';
import type { DegradeWarning } from '../src/degrade';
import { createFakePenpot } from './backends/penpot/_fakePenpot';
import { makeFakeSessionBackend } from './session/_fakeSessionBackend';

const STOPS = [
  { color: '#ff0000', position: 0 },
  { color: '#0000ff', position: 1 },
] as const;

/** A linear gradient whose 2×3 transform carries a shear penpot's axis model cannot hold. */
const shearedGradient = () =>
  linearGradient({
    angle: 0,
    stops: [...STOPS],
    transform: [1, 0.5, 0, 0, 1, 0],
  });

/** An angle-only linear gradient — no transform, so no shear, so a lossless penpot conversion. */
const faithfulGradient = () => linearGradient({ angle: 90, stops: [...STOPS] });

describe('runtime degrade-warning channel — createUniversal onDegrade sink (one-shot)', () => {
  it('a sheared gradient fill fires onDegrade with an enriched DegradeWarning', async () => {
    const { penpot, page } = createFakePenpot();
    const onDegrade = vi.fn<(w: DegradeWarning) => void>();
    const universal = createUniversal(createPenpotBackend(penpot), {
      onDegrade,
    });

    const ref = await universal.createRectangle({ fills: [shearedGradient()] });

    expect(onDegrade).toHaveBeenCalledTimes(1);
    expect(onDegrade.mock.calls[0]![0]).toMatchObject({
      field: 'gradientShear',
      host: 'penpot',
      ref,
    });
    // The loss is non-fatal — the fill still renders (axis-aligned).
    expect(page.children[0]!.fills[0]!.fillColorGradient!.type).toBe('linear');
  });

  it('a lossless (shear-free) gradient fill does NOT fire onDegrade', async () => {
    const { penpot } = createFakePenpot();
    const onDegrade = vi.fn<(w: DegradeWarning) => void>();
    const universal = createUniversal(createPenpotBackend(penpot), {
      onDegrade,
    });

    await universal.createRectangle({ fills: [faithfulGradient()] });

    expect(onDegrade).not.toHaveBeenCalled();
  });

  it('no onDegrade sink → a sheared gradient still commits (the warning is simply discarded)', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));
    await expect(
      universal.createRectangle({ fills: [shearedGradient()] }),
    ).resolves.toBeDefined();
    expect(page.children).toHaveLength(1);
  });
});

describe('runtime degrade-warning channel — HostBackend.commit returns the landed warnings', () => {
  it('commit returns the gradientShear warning for a sheared fill', async () => {
    const { penpot } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const ref = nodeId('r-1');
    const ops: Operation[] = [
      {
        kind: 'create',
        ref,
        nodeKind: 'rect',
        config: { fills: [shearedGradient()] },
      },
    ];
    const warnings = await backend.commit('sheared', ops);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      field: 'gradientShear',
      host: 'penpot',
      ref,
    });
  });

  it('commit returns [] for a clean commit', async () => {
    const { penpot } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const ref = nodeId('r-1');
    const ops: Operation[] = [
      {
        kind: 'create',
        ref,
        nodeKind: 'rect',
        config: { fills: [faithfulGradient()] },
      },
    ];
    const warnings = await backend.commit('clean', ops);
    expect(warnings).toEqual([]);
  });
});

describe('runtime degrade-warning channel — openPluginSession onDegrade sink (long-lived)', () => {
  it('a warning returned by an action commit is forwarded to onDegrade', async () => {
    const { backend } = makeFakeSessionBackend();
    const warning: DegradeWarning = {
      field: 'gradientShear',
      reason: 'penpot has no gradient shear; axis recovered',
      from: [1, 0.5, 0, 0, 1, 0],
      to: { startX: 0.5, startY: 1, endX: 0.5, endY: 0 },
      host: 'penpot',
      ref: nodeId('n-1'),
    };
    // A session backend whose commit reports one warning per landed action.
    const reporting: SessionBackend = {
      ...backend,
      commit: async () => [warning],
    };
    const onDegrade = vi.fn<(w: DegradeWarning) => void>();

    const session = await openPluginSession(
      reporting,
      'figma',
      {
        main(api) {
          (api as FigmaSessionLike).createRectangle();
        },
      },
      { onDegrade },
    );

    expect(onDegrade).toHaveBeenCalledTimes(1);
    expect(onDegrade.mock.calls[0]![0]).toBe(warning);
    session.close();
  });

  it('an action that lands no warnings does NOT fire onDegrade', async () => {
    const { backend } = makeFakeSessionBackend();
    const onDegrade = vi.fn<(w: DegradeWarning) => void>();
    const session = await openPluginSession(
      backend,
      'figma',
      {
        main(api) {
          (api as FigmaSessionLike).createRectangle();
        },
      },
      { onDegrade },
    );
    expect(onDegrade).not.toHaveBeenCalled();
    session.close();
  });
});
