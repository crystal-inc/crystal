import { expect, test } from '@playwright/test';

test.describe('candidate renderer product parity', () => {
  test('renders the first frozen fixture through two independent product setups', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixtures = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      const first = (fixtures.CANDIDATE_RENDERER_PARITY_FIXTURES as readonly unknown[])[0];
      return (harness.runCandidateRendererParityFixture as (fixture: unknown) => Promise<unknown>)(
        first,
      );
    });

    expect(result).toMatchObject({ matches: true, fixtureId: 'basic-rect' });
  });

  test('keeps paragraphs, marks, and lists in parity with exact frozen Inter bytes', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixturesModule = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      const fixtures = await (
        fixturesModule.loadCandidateRendererParityFixtures as () => Promise<
          readonly { readonly id: string; readonly capabilities: readonly string[] }[]
        >
      )();
      const fixture = fixtures.find(({ id }) => id === 'rich-text');
      if (!fixture) throw new Error('rich-text fixture is missing');
      const parity = await (
        harness.runCandidateRendererParityFixture as (value: unknown) => Promise<unknown>
      )(fixture);
      return { fixture, parity };
    });

    expect(result.fixture.capabilities).toEqual(
      expect.arrayContaining(['text', 'paragraphs', 'marks', 'lists']),
    );
    expect(result.parity).toMatchObject({ matches: true, fixtureId: 'rich-text' });
  });

  test('rejects a missing exact font as typed data instead of silently falling back', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixturesModule = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      return (
        harness.runCandidateRendererFontFallbackRejection as (fixture: unknown) => Promise<unknown>
      )(fixturesModule.CANDIDATE_RENDERER_FONT_FALLBACK_REJECTION);
    });

    expect(result).toMatchObject({ rejected: true, hostCreated: false });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'missing-resource', resourceKind: 'font' }),
      ]),
    );
  });

  test('keeps the locked visual surface in product parity', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixturesModule = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      const fixtures = await (
        fixturesModule.loadCandidateRendererParityFixtures as () => Promise<
          readonly { readonly id: string; readonly capabilities: readonly string[] }[]
        >
      )();
      const fixture = fixtures.find(({ id }) => id === 'visual-surface');
      if (!fixture) throw new Error('visual-surface fixture is missing');
      const parity = await (
        harness.runCandidateRendererParityFixture as (value: unknown) => Promise<{
          readonly matches: boolean;
          readonly isolated: { readonly diagnostics: readonly unknown[] };
          readonly product: { readonly diagnostics: readonly unknown[] };
        }>
      )(fixture);
      return { fixture, parity };
    });

    expect(result.fixture.capabilities).toEqual(
      expect.arrayContaining([
        'gradients',
        'stroke-inside',
        'stroke-center',
        'stroke-outside',
        'per-corner-radii',
        'effects',
        'clipping',
        'opacity',
        'blending',
        'nested-transforms',
      ]),
    );
    expect(result.parity.matches).toBe(true);
    expect(result.parity.isolated.diagnostics).toEqual(result.parity.product.diagnostics);
  });

  test('registers exact image bytes before exporting materialized auto-layout', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixturesModule = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      const fixtures = await (
        fixturesModule.loadCandidateRendererParityFixtures as () => Promise<
          readonly { readonly id: string; readonly capabilities: readonly string[] }[]
        >
      )();
      const fixture = fixtures.find(({ id }) => id === 'image-auto-layout');
      if (!fixture) throw new Error('image-auto-layout fixture is missing');
      const parity = await (
        harness.runCandidateRendererParityFixture as (value: unknown) => Promise<{
          readonly matches: boolean;
          readonly isolated: { readonly diagnostics: readonly unknown[] };
          readonly product: { readonly diagnostics: readonly unknown[] };
        }>
      )(fixture);
      return { fixture, parity };
    });

    expect(result.fixture.capabilities).toEqual(
      expect.arrayContaining([
        'images',
        'exact-image-bytes',
        'auto-layout',
        'materialized-layout',
        'nested-transforms',
      ]),
    );
    expect(result.parity.matches).toBe(true);
    expect(result.parity.isolated.diagnostics).toEqual(result.parity.product.diagnostics);
  });

  test('renders canonical component dependency closure with frozen variable provenance', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');

    const result = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixturesModule = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      const fixtures = await (
        fixturesModule.loadCandidateRendererParityFixtures as () => Promise<
          readonly {
            readonly id: string;
            readonly capabilities: readonly string[];
            readonly snapshot: { readonly rootIds: readonly string[]; readonly nodes: readonly unknown[] };
          }[]
        >
      )();
      const fixture = fixtures.find(({ id }) => id === 'component-variables');
      if (!fixture) throw new Error('component-variables fixture is missing');
      const parity = await (
        harness.runCandidateRendererParityFixture as (value: unknown) => Promise<{
          readonly matches: boolean;
          readonly isolated: { readonly diagnostics: readonly unknown[] };
          readonly product: { readonly diagnostics: readonly unknown[] };
        }>
      )(fixture);
      return { fixture, parity };
    });

    expect(result.fixture.capabilities).toEqual(
      expect.arrayContaining([
        'component-sets',
        'variants',
        'components',
        'instances',
        'component-dependency-closure',
        'variables',
        'variable-modes',
        'active-variable-mode',
        'materialized-effective-values',
      ]),
    );
    expect(result.fixture.snapshot.rootIds).toHaveLength(1);
    expect(result.fixture.snapshot.nodes.length).toBeGreaterThan(1);
    expect(result.parity.matches).toBe(true);
    expect(result.parity.isolated.diagnostics).toEqual(result.parity.product.diagnostics);
  });

  test('the frozen corpus covers every locked Experiment 0 capability', async ({ page }) => {
    await page.goto('/');

    const coverage = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const module = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const fixtures = await (
        module.loadCandidateRendererParityFixtures as () => Promise<
          readonly { readonly capabilities: readonly string[] }[]
        >
      )();
      const rejection = module.CANDIDATE_RENDERER_FONT_FALLBACK_REJECTION as {
        readonly capabilities: readonly string[];
      };
      const required = module.CANDIDATE_RENDERER_REQUIRED_CAPABILITIES as readonly string[];
      const covered = new Set([
        ...fixtures.flatMap(({ capabilities }) => capabilities),
        ...rejection.capabilities,
      ]);
      return {
        required: [...required],
        missing: [...required].filter((capability) => !covered.has(capability)),
      };
    });

    expect(coverage.required.length).toBeGreaterThan(0);
    expect(coverage.missing).toEqual([]);
  });

  test('the oracle detects an isolated-only scale mutation', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');

    const results = await page.evaluate(async () => {
      const load = new Function('path', 'return import(path)') as (
        path: string,
      ) => Promise<Record<string, unknown>>;
      const fixturesModule = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParity.ts',
      );
      const harness = await load(
        '/src/features/editor/core/engine/renderCore/fixtures/candidateRendererParityHarness.ts',
      );
      const fixture = (
        fixturesModule.CANDIDATE_RENDERER_PARITY_FIXTURES as readonly unknown[]
      )[0];
      const run = harness.runCandidateRendererParityFixture as (
        value: unknown,
        options?: { readonly isolatedScale?: number },
      ) => Promise<unknown>;
      return {
        normal: await run(fixture),
        mutated: await run(fixture, { isolatedScale: 2 }),
      };
    });

    expect(results.normal).toMatchObject({ matches: true, mutation: null });
    expect(results.mutated).toMatchObject({
      matches: false,
      mutation: {
        kind: 'isolated-scale',
        productScale: 1,
        isolatedScale: 2,
      },
    });
  });
});
