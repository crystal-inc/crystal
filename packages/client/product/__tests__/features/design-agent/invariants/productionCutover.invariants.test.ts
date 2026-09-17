import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = join(process.cwd(), 'src');
const designAgentRoot = join(sourceRoot, 'features/design-agent');

function sourceFiles(path: string): string[] {
  return readdirSync(path).flatMap((entry) => {
    const absolute = join(path, entry);
    return statSync(absolute).isDirectory()
      ? sourceFiles(absolute)
      : /\.(?:ts|tsx)$/.test(entry)
        ? [absolute]
        : [];
  });
}

function productionFiles(): string[] {
  return sourceFiles(sourceRoot).filter((path) => {
    const name = relative(sourceRoot, path);
    return (
      !name.startsWith('features/editor/devtools/') &&
      !name.startsWith('features/editor/bench/') &&
      !name.startsWith('features/editor/spike/') &&
      !name.startsWith('features/e2e-fixtures/')
    );
  });
}

describe('design-agent production cutover', () => {
  it('deletes every legacy client-side design generator instead of mounting a fallback', () => {
    const legacyRoots = [
      join(sourceRoot, 'features/live-draft'),
      join(sourceRoot, 'features/frontier-dev'),
    ];
    expect(
      legacyRoots.flatMap((root) =>
        existsSync(root) ? sourceFiles(root) : [],
      ),
    ).toEqual([]);
  });

  it('keeps legacy routes, local canonical writers, and caller authority out of production', () => {
    const combined = productionFiles()
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    expect(combined).not.toMatch(/frontierDraft\s*\.\s*generate/);
    expect(combined).not.toMatch(
      /frontierRun\s*\.\s*(?:acceptCandidate|commitCandidate)/,
    );
    expect(combined).not.toMatch(/\bcommitAcceptedCandidate\b/);
    expect(combined).not.toMatch(
      /\b(?:applyDraftCandidate|applyPreparedDraftCandidate|applyCandidateOperations|atomicWithPreparedCandidateResources)\b/,
    );
  });

  it('has no local RunEvent schema or browser-supplied model/provider/actor in design requests', () => {
    const combined = sourceFiles(designAgentRoot)
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    expect(combined).not.toMatch(/(?:const|let|var)\s+RunEventSchema\b/);
    expect(combined).not.toMatch(
      /DesignRunRequestSnapshotV1[\s\S]*?\b(?:actorId|modelId|providerId)\s*:/,
    );
  });

  it('mounts the design panel without a DEV ancestor and keeps its dependency direction closed', () => {
    const chat = readFileSync(
      join(
        sourceRoot,
        'features/editor/templates/primary/DesignAgentSpace.tsx',
      ),
      'utf8',
    );
    const layout = readFileSync(
      join(sourceRoot, 'features/editor/templates/primary/Layout.tsx'),
      'utf8',
    );
    const designSources = sourceFiles(designAgentRoot).map((path) => ({
      path: relative(designAgentRoot, path),
      source: readFileSync(path, 'utf8'),
    }));

    expect(chat).toContain('<DesignRunPanel');
    expect(layout).not.toContain('useAvailableAgentModels');
    expect(layout).not.toContain('AiChatSpace');
    expect(chat).not.toContain('import.meta.env.DEV');
    expect(layout).not.toMatch(/import\.meta\.env\.DEV[\s\S]{0,500}DesignRun/);
    expect(
      designSources.filter(({ source }) =>
        /from ['"][^'"]*WorkspaceDoc[^'"]*['"]/.test(source),
      ),
    ).toEqual([]);
    expect(
      designSources
        .filter(({ source }) =>
          /from ['"]@repo\/engine\/scene['"]/.test(source),
        )
        .map(({ path }) => path)
        .sort(),
    ).toEqual(['checkpointProjection.ts']);
  });

  it('owns authenticated collaboration and the design registry above the editor panel lifetime', () => {
    const app = readFileSync(join(sourceRoot, 'ProductApp.tsx'), 'utf8');
    const layout = readFileSync(
      join(sourceRoot, 'features/editor/templates/primary/Layout.tsx'),
      'utf8',
    );

    expect(app).toContain('<AuthBoundary');
    expect(app).toContain('<WorkspaceRealtimeProvider');
    expect(app.match(/<WorkspaceRealtimeProvider\b/g)).toHaveLength(1);
    expect(app.indexOf('<AuthBoundary')).toBeLessThan(
      app.indexOf('<DesignRunApplicationProvider'),
    );
    expect(app).not.toMatch(/designAgent\s*\?\?\s*null/);
    expect(app).toContain('DESIGN_AGENT_RUNTIME_MISSING');
    expect(layout).toMatch(
      /useBootstrapWorkspace\(\s*workspaceId,\s*realtimeDocument \?\? undefined,?\s*\)/,
    );
  });
});
