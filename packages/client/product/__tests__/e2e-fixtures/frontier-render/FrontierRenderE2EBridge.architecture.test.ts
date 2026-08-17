import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = join(process.cwd(), 'src');
const canvasRoot = readFileSync(
  join(
    sourceRoot,
    'features/editor/ui/editor/components/CanvasRoot.tsx',
  ),
  'utf8',
);

describe('frontier render E2E bridge architecture', () => {
  it('uses the direct statically removable E2E guard at the sole production edge', () => {
    expect(canvasRoot).toMatch(
      /const FrontierRenderE2EBridge =\s*import\.meta\.env\.VITE_E2E === ['"]true['"]\s*\?\s*lazy\(/,
    );
    expect(canvasRoot).toContain(
      "import('@/features/e2e-fixtures/frontier-render/FrontierRenderE2EBridge')",
    );
    expect(canvasRoot).toContain('<FrontierRenderE2EBridge />');
  });

  it('keeps the marker and bridge import out of every other normal production module', () => {
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    const matches = execFileSync(
      'rg',
      [
        '-l',
        '__FRONTIER_RENDER_E2E_BRIDGE_V1__|FrontierRenderE2EBridge',
        sourceRoot,
      ],
      { encoding: 'utf8' },
    )
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((path) => path.replaceAll('\\', '/'));
    expect(matches.sort()).toEqual(
      [
        join(
          sourceRoot,
          'features/e2e-fixtures/frontier-render/FrontierRenderE2EBridge.tsx',
        ),
        join(
          sourceRoot,
          'features/editor/ui/editor/components/CanvasRoot.tsx',
        ),
      ]
        .map((path) => path.replaceAll('\\', '/'))
        .sort(),
    );
  });

  it('has no effect hook or caller-authored scene/workspace mutation surface', () => {
    const bridge = readFileSync(
      join(
        sourceRoot,
        'features/e2e-fixtures/frontier-render/FrontierRenderE2EBridge.tsx',
      ),
      'utf8',
    );
    const coordinator = readFileSync(
      join(
        sourceRoot,
        'features/e2e-fixtures/frontier-render/frontierRenderCoordinator.ts',
      ),
      'utf8',
    );
    expect(bridge).toContain('__FRONTIER_RENDER_E2E_BRIDGE_V1__');
    expect(bridge).not.toMatch(/useEffect/);
    expect(`${bridge}\n${coordinator}`).not.toMatch(
      /serializedSnapshot|workspaceId|acceptCandidate|commitCandidate|placeCandidate|importScene|browser\.execute/,
    );
    expect(coordinator).toContain(
      'createSceneRasterizer(getClientHost().detachedRenderer)',
    );
    expect(coordinator).toContain(
      'produceCandidateRenderSet(rasterizer, request, signal)',
    );
  });
});
