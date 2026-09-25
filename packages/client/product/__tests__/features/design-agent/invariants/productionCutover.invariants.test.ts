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

function read(path: string): string {
  return readFileSync(join(sourceRoot, path), 'utf8');
}

/**
 * The design agent ships UNDER the product's AI panel: the agent's canvas work
 * runs as a durable server-owned design run, the decision is taken on the
 * canvas, and the complete run surface is a development tool. These are the
 * structural facts that keep it that way.
 */
describe('design-agent production cutover', () => {
  it('has no second client-side design generator and no production consumer of the dev harness', () => {
    expect(existsSync(join(sourceRoot, 'features/live-draft'))).toBe(false);
    const devHarness = join(sourceRoot, 'features/frontier-dev');
    const consumers = productionFiles().filter(
      (path) =>
        !path.startsWith(devHarness) &&
        /from ['"]@\/features\/frontier-dev/.test(readFileSync(path, 'utf8')),
    );
    expect(consumers).toEqual([]);
  });

  it('never writes a candidate into the document from the design-agent feature', () => {
    const combined = sourceFiles(designAgentRoot)
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    expect(combined).not.toMatch(/\bcommitAcceptedCandidate\b/);
    expect(combined).not.toMatch(
      /\b(?:applyCanvasCandidate|applyPreparedCanvasCandidate|applyDraftCandidate|applyPreparedDraftCandidate|applyCandidateOperations|atomicWithPreparedCandidateResources)\b/,
    );
    expect(combined).not.toMatch(/\bdoc\.atomic\b/);
    expect(combined).not.toMatch(/frontierDraft\s*\.\s*generate/);
  });

  it('keeps the legacy accept/commit design routes out of the product', () => {
    const combined = productionFiles()
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(combined).not.toMatch(
      /frontierRun\s*\.\s*(?:acceptCandidate|commitCandidate)/,
    );
    expect(combined).not.toMatch(/\bcommitAcceptedCandidate\b/);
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

  it('binds the run above the editor body, reviews on the canvas with status in the conversation, and keeps diagnostics in devtools', () => {
    const layout = read('features/editor/templates/primary/Layout.tsx');
    const review = read(
      'features/design-agent/ui/DesignRunConversationReview.tsx',
    );
    const chat = read('features/editor/ai-chat/AiChatSpace.tsx');

    const canvasReview = read(
      'features/design-agent/ui/DesignRunCanvasReview.tsx',
    );

    // The proposal belongs on the canvas, with progress in the conversation.
    expect(layout).toContain('<DesignRunWorkspaceProvider');
    expect(layout).toContain('<DesignRunCanvasReview');
    expect(chat).toContain('<DesignRunConversationReview');
    expect(layout).toContain('createDesignRunCanvasGeneration(');
    expect(layout).not.toContain('import.meta.env.DEV');
    expect(review).not.toContain('import.meta.env.DEV');
    expect(canvasReview).toContain("kind: 'APPROVE'");
    expect(canvasReview).toContain("kind: 'REJECT'");

    // The complete run surface renders only under the devtools shell.
    const panelConsumers = productionFiles().filter((path) =>
      /from ['"][^'"]*\/ui\/DesignRunPanel['"]/.test(
        readFileSync(path, 'utf8'),
      ),
    );
    expect(
      panelConsumers.map((path) => relative(sourceRoot, path)).sort(),
    ).toEqual([
      // The provider names the panel's PROPS type; the barrel exports the panel.
      'features/design-agent/composition/DesignRunWorkspaceProvider.tsx',
      'features/design-agent/index.ts',
    ]);

    // Design sources reach the document only through the projection targets.
    const designSources = sourceFiles(designAgentRoot).map((path) => ({
      path: relative(designAgentRoot, path),
      source: readFileSync(path, 'utf8'),
    }));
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
    ).toEqual([
      'checkpoints/checkpointProjection.ts',
      'checkpoints/presentedCheckpoint.ts',
    ]);
  });

  it('owns authentication, realtime collaboration and the design registry above the editor route', () => {
    const app = read('ProductApp.tsx');
    expect(app).toContain('<AuthBoundary');
    expect(app).toContain('<WorkspaceRealtimeProvider');
    expect(app.match(/<WorkspaceRealtimeProvider\b/g)).toHaveLength(1);
    expect(app).toContain('<DesignRunApplicationProvider');
    // Every composition supplies the session, so the runtime is always bound to it.
    expect(app).toContain('authSession={auth.session}');
    expect(app).toMatch(
      /designAgent\s*\?\s*acquireDesignRunApplication\(designAgent, auth\.session\)/,
    );
    const layout = read('features/editor/templates/primary/Layout.tsx');
    expect(layout).toMatch(
      /useBootstrapWorkspace\(\s*workspaceId,\s*realtimeDocument \?\? undefined,?\s*\)/,
    );
  });
});
