/**
 * "One text-layout authority" as a checked property rather than a claim
 * (CRY-165, ruling R4).
 *
 * There are two seams — POSITIONS (`activeTextLayoutSource`) and SIZING
 * (`activeTextLayoutMetricsProvider`) — and the thing that makes them one
 * authority is that both are built from the same `RenderCoreHost` and the same
 * `DeltaSerializerV2`. Bind them to two different pairs and each seam is
 * internally consistent while describing a different document, which is
 * invisible to any test that installs only one of them. These are the tests
 * that install both.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installTextLayoutSource } from '../../../src/render-core/readback/installTextLayoutSource';
import { installTextLayoutMetricsProvider } from '../../../src/render-core/readback/installTextLayoutMetricsProvider';
import {
  assertTextLayoutSeamsShareBinding,
  recordTextLayoutMetricsBinding,
  recordTextLayoutSourceBinding,
  textLayoutSeamBindings,
  textLayoutSeamsShareBinding,
} from '../../../src/render-core/readback/textLayoutSeamBinding';
import { setActiveTextLayoutSource } from '../../../src/render-core/readback/activeTextLayoutSource';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics/activeTextLayoutMetricsProvider';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import type { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';

afterEach(() => {
  setActiveTextLayoutSource(null);
  setActiveTextLayoutMetricsProvider(null);
  recordTextLayoutSourceBinding(null);
  recordTextLayoutMetricsBinding(null);
});

function makeCore(): RenderCoreHost {
  return {
    layoutSnapshot: () => new Uint8Array(0),
    textLayoutMetrics: () => new Uint8Array(0),
  } as unknown as RenderCoreHost;
}

function makeSerializer(): DeltaSerializerV2 {
  return {
    internedId: () => 1,
    expectedTextLayoutRevision: () => 1,
    resolveFontId: () => 1,
  } as unknown as DeltaSerializerV2;
}

describe('text layout seam binding', () => {
  it('records the same core and serializer for both seams when they are installed together', () => {
    const core = makeCore();
    const serializer = makeSerializer();

    installTextLayoutSource(core, serializer);
    installTextLayoutMetricsProvider(core, serializer);

    const { source, metrics } = textLayoutSeamBindings();
    expect(source).toEqual({ core, serializer });
    expect(metrics).toEqual({ core, serializer });
    expect(textLayoutSeamsShareBinding()).toBe(true);
    expect(() => assertTextLayoutSeamsShareBinding()).not.toThrow();
  });

  it('detects a split brain: two seams bound to two different cores', () => {
    const serializer = makeSerializer();
    installTextLayoutSource(makeCore(), serializer);
    installTextLayoutMetricsProvider(makeCore(), serializer);

    expect(textLayoutSeamsShareBinding()).toBe(false);
    expect(() => assertTextLayoutSeamsShareBinding()).toThrow(
      /different render-core origins/,
    );
  });

  it('detects a split brain: one core, two serializers (two interned-id spaces)', () => {
    const core = makeCore();
    installTextLayoutSource(core, makeSerializer());
    installTextLayoutMetricsProvider(core, makeSerializer());

    expect(textLayoutSeamsShareBinding()).toBe(false);
    expect(() => assertTextLayoutSeamsShareBinding()).toThrow();
  });

  it('a host that cannot measure synchronously is a degraded configuration, not a disagreement', () => {
    const core = {
      layoutSnapshot: () => new Uint8Array(0),
    } as unknown as RenderCoreHost;
    const serializer = makeSerializer();

    installTextLayoutSource(core, serializer);
    installTextLayoutMetricsProvider(core, serializer);

    // Positions available, sizing deliberately cleared: Scene Geometry writes
    // no text box rather than an estimated one, and there is nothing for the
    // two seams to disagree about.
    expect(textLayoutSeamBindings().metrics).toBeNull();
    expect(() => assertTextLayoutSeamsShareBinding()).not.toThrow();
  });

  it('clears both records when the core goes away', () => {
    const serializer = makeSerializer();
    installTextLayoutSource(makeCore(), serializer);
    installTextLayoutSource(null, serializer);
    installTextLayoutMetricsProvider(null, serializer);

    expect(textLayoutSeamBindings()).toEqual({ source: null, metrics: null });
    expect(() => assertTextLayoutSeamsShareBinding()).not.toThrow();
  });

  it('is asserted at the one site that binds them', () => {
    // The guard is worthless if nothing calls it, and the only place that can
    // call it usefully is the one place that runs both installers.
    const source = readFileSync(
      resolve(
        process.cwd(),
        'src/render-core/engine/RenderCoreGraphBinding.ts',
      ),
      'utf8',
    );
    expect(source).toContain('installTextLayoutSource(');
    expect(source).toContain('installTextLayoutMetricsProvider(');
    expect(source).toContain('assertTextLayoutSeamsShareBinding()');
  });
});
