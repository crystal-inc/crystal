import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const uiRoot = join(process.cwd(), 'src/features/design-agent/ui');

function productionUiSource(): string {
  return readdirSync(uiRoot)
    .filter((entry) => entry.endsWith('.ts') || entry.endsWith('.tsx'))
    .sort()
    .map((entry) => readFileSync(join(uiRoot, entry), 'utf8'))
    .join('\n');
}

describe('design run UI architecture', () => {
  it('uses subscription and event handlers without useEffect synchronization', () => {
    expect(productionUiSource()).not.toMatch(/\buseEffect\b/);
  });

  it('contains no canonical or local scene writer and no production DEV gate', () => {
    const source = productionUiSource();
    const conversationReview = readFileSync(
      join(uiRoot, 'DesignRunConversationReview.tsx'),
      'utf8',
    );
    const devtoolsTab = readFileSync(
      join(
        process.cwd(),
        'src/features/editor/devtools/tabs/design-run/DesignRunTab.tsx',
      ),
      'utf8',
    );

    expect(source).not.toContain('import.meta.env.DEV');
    expect(conversationReview).not.toContain('import.meta.env.DEV');
    // The decision reads the bound document's run; the complete panel is the
    // development tool's, hosted from the same published binding.
    expect(conversationReview).toContain('useDesignRunWorkspacePanel()');
    expect(devtoolsTab).toContain('<DesignRunPanel');
    expect(source).not.toMatch(
      /commitAcceptedCandidate|applyCandidateOperations/,
    );
    expect(source).not.toMatch(
      /applyDraftCandidate|applyPreparedDraftCandidate/,
    );
    expect(source).not.toMatch(/atomicWithPreparedCandidateResources/);
    expect(source).not.toMatch(/WorkspaceDoc|LocalScene/);
  });
});
