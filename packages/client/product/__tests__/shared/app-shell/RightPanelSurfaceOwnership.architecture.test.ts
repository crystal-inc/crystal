import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const source = (...parts: readonly string[]) =>
  readFileSync(join(PRODUCT_ROOT, 'src', ...parts), 'utf8');
const sourcePath = (...parts: readonly string[]) =>
  join(PRODUCT_ROOT, 'src', ...parts);
const joined = (...parts: readonly string[]) => parts.join('');

describe('right panel surface ownership', () => {
  it('composes one AppShell surface in both real right panels', () => {
    const editorLayout = source(
      'features',
      'editor',
      'templates',
      'primary',
      'Layout.tsx',
    );
    const editorInspector = source(
      'features',
      'editor',
      'templates',
      'primary',
      'Inspector.tsx',
    );
    const dashboardShell = source(
      'features',
      'workspace-dashboard',
      'shell',
      'WorkspaceAppShell.tsx',
    );
    const surface = source(
      'shared',
      'app-shell',
      'components',
      'RightPanelSurface.tsx',
    );

    expect(editorLayout).toContain('<AppShell.RightPanel.Overlay');
    expect(editorLayout).toContain('<AppShell.RightPanel.Surface>');
    expect(dashboardShell).toContain('<AppShell.RightPanel.Track');
    expect(dashboardShell).toContain('<AppShell.RightPanel.Surface>');
    expect(surface).toContain('FloatingContainer');

    for (const featureSource of [editorInspector, dashboardShell]) {
      expect(featureSource).not.toContain('FloatingContainer');
      expect(featureSource).not.toContain('boxShadow');
      expect(featureSource).not.toContain('floating-shadow');
      expect(featureSource).not.toContain('app-surface-shadow');
    }
  });

  it('removes the competing panel surface APIs without aliases', () => {
    const panelIndex = source('shared', 'panel', 'index.ts');
    const panelController = source(
      'shared',
      'panel',
      'hooks',
      'usePanelController.ts',
    );

    expect(
      existsSync(
        sourcePath('shared', 'panel', 'components', joined('Root', '.tsx')),
      ),
    ).toBe(false);
    expect(
      existsSync(
        sourcePath('shared', 'panel', 'components', joined('Stack', '.tsx')),
      ),
    ).toBe(false);
    expect(panelIndex).toContain('Docked');
    expect(panelIndex).not.toContain(joined('Panel', 'Root'));
    expect(panelIndex).not.toContain(joined('Panel', 'Stack'));
    expect(panelController).not.toContain(joined('own', 'Glass'));
  });

  it('keeps right-panel toggle visuals inside the shared control', () => {
    const panelToggle = source(
      'shared',
      'app-shell',
      'controls',
      'PanelToggle.tsx',
    );
    const editorLayout = source(
      'features',
      'editor',
      'templates',
      'primary',
      'Layout.tsx',
    );
    const dashboardShell = source(
      'features',
      'workspace-dashboard',
      'shell',
      'WorkspaceAppShell.tsx',
    );
    const panelToggleUsage = (featureSource: string) =>
      featureSource.match(/<AppShell\.PanelToggle[\s\S]*?\/>/)?.[0] ?? '';

    expect(panelToggle).toContain("'className' | 'style'");
    for (const featureSource of [editorLayout, dashboardShell]) {
      const usage = panelToggleUsage(featureSource);
      expect(usage).not.toContain('className=');
      expect(usage).not.toContain('style=');
    }
  });
});
