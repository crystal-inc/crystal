import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';

const PRODUCT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const source = (...parts: readonly string[]) =>
  readFileSync(join(PRODUCT_ROOT, 'src', ...parts), 'utf8');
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
    expect(editorLayout).toContain('<AppShell.RightPanel.Surface');
    expect(dashboardShell).toContain('<AppShell.RightPanel.Track');
    expect(dashboardShell).toContain('<AppShell.RightPanel.Surface');
    expect(surface).toContain('FloatingContainer');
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
      expect(usages.length).toBeGreaterThan(0);
      for (const usage of usages) {
        expect(usage).not.toContain('className=');
        expect(usage).not.toContain('style=');
      }
    }
  });
});
