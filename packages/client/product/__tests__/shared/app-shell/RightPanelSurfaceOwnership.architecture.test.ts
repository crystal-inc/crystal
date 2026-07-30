import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const source = (...parts: readonly string[]) =>
  readFileSync(join(PRODUCT_ROOT, 'src', ...parts), 'utf8');
const sourcePath = (...parts: readonly string[]) =>
  join(PRODUCT_ROOT, 'src', ...parts);
const joined = (...parts: readonly string[]) => parts.join('');
type SharedPanelToggleProps = ComponentProps<
  typeof import('@/shared/app-shell/controls/PanelToggle').PanelToggle
>;
const PANEL_TOGGLE_ACCEPTS_CLASS_NAME: 'className' extends keyof SharedPanelToggleProps
  ? true
  : false = false;
const PANEL_TOGGLE_ACCEPTS_STYLE: 'style' extends keyof SharedPanelToggleProps
  ? true
  : false = false;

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
    const panelToggleUsages = (featureSource: string) =>
      [...featureSource.matchAll(/<AppShell\.PanelToggle[\s\S]*?\/>/g)].map(
        ([usage]) => usage,
      );

    expect(PANEL_TOGGLE_ACCEPTS_CLASS_NAME).toBe(false);
    expect(PANEL_TOGGLE_ACCEPTS_STYLE).toBe(false);
    for (const featureSource of [editorLayout, dashboardShell]) {
      const usages = panelToggleUsages(featureSource);
      expect(usages).toHaveLength(1);
      const [usage] = usages;
      expect(usage).not.toContain('className=');
      expect(usage).not.toContain('style=');
    }
  });
});
