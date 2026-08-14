import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readProductSource = (path: string): string =>
  readFileSync(new URL(`../../../src/${path}`, import.meta.url), 'utf8');

describe('frontier evaluator development boundary', () => {
  it('keeps the evaluator route behind direct development-only lazy gates', () => {
    const productApp = readProductSource('ProductApp.tsx');

    expect(productApp).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*lazy\(\s*\(\)\s*=>\s*import\(\s*['"]@\/features\/frontier-evaluator\/FrontierEvaluatorRoute['"]\s*\)/s,
    );
    expect(productApp).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*['"]\/dev\/frontier-evaluator['"]\s*:\s*null/s,
    );
    expect(productApp).not.toMatch(/^import\s+.*frontier-evaluator.*from/m);
  });

  it('keeps evaluator production files display-only and the route fixture-local', () => {
    const featureFiles = [
      'features/frontier-evaluator/contracts.ts',
      'features/frontier-evaluator/FrontierEvaluatorPanel.tsx',
      'features/frontier-evaluator/frontierEvaluatorFixture.ts',
      'features/frontier-evaluator/FrontierEvaluatorRoute.tsx',
      'features/frontier-evaluator/index.ts',
    ];
    const featureSource = featureFiles.map(readProductSource).join('\n');
    const route = readProductSource(
      'features/frontier-evaluator/FrontierEvaluatorRoute.tsx',
    );

    expect(featureSource).not.toMatch(
      /@repo\/(?:ai|workspace)|@\/shared\/api|@\/features\/frontier-render|use[A-Z]\w*Store|useEffect|onAccept|onApprove|onCommit|onPlace/,
    );
    const jsxEventHandlers = Array.from(
      featureSource.matchAll(/\bon([A-Z]\w*)\s*=/g),
      ([, handlerName]) => `on${handlerName}`,
    );

    expect(jsxEventHandlers).toEqual(['onError']);
    expect(route.match(/from ['"]\.\/frontierEvaluatorFixture['"]/g)).toHaveLength(1);
    expect(route).toContain(
      '<FrontierEvaluatorPanel state={frontierEvaluatorFixtureState} />',
    );
  });
});
