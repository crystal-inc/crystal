import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { cssToPixi } from '@repo/paint';
import { createStateProvider, AI_SELECTION_COLOR } from '@/features/editor/core/engine/stateProvider';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

/**
 * The renderer's SelectionRenderer reads `selectionColor` off `getTheme()`,
 * which caches its result keyed by `theme|pattern|color|aiMode`. AI mode must
 * flip the selection highlight to purple AND bust that cache so the renderer
 * picks up the new color on the very next poll. (App theme defaults to 'light'
 * — left untouched here because the persist middleware needs a real
 * localStorage that jsdom doesn't supply.)
 */
describe('stateProvider.getTheme — AI mode purple selection', () => {
  beforeEach(() => {
    useAiAgentStore.setState({ aiMode: false });
  });

  afterEach(() => {
    useAiAgentStore.setState({ aiMode: false });
  });

  it('returns the default selection color when AI mode is off', () => {
    const provider = createStateProvider();
    const theme = provider.getTheme();
    // jsdom has no CSS vars, so getTheme falls back to the default --selection.
    expect(theme.selectionColor).toBe(cssToPixi('#2196F3'));
    expect(theme.selectionColor).not.toBe(AI_SELECTION_COLOR);
  });

  it('returns the AI purple selection color when AI mode is on', () => {
    useAiAgentStore.setState({ aiMode: true });
    const provider = createStateProvider();
    const theme = provider.getTheme();
    expect(theme.selectionColor).toBe(AI_SELECTION_COLOR);
  });

  it('busts the theme cache across an AI-mode toggle', () => {
    const provider = createStateProvider();

    // Prime the cache with AI mode off.
    const off = provider.getTheme().selectionColor;

    // Toggle AI mode on — the cache must NOT return the stale off-mode color.
    useAiAgentStore.getState().setAiMode(true);
    const on = provider.getTheme().selectionColor;
    expect(on).toBe(AI_SELECTION_COLOR);
    expect(on).not.toBe(off);

    // Toggle back off — cache busts again, default color returns.
    useAiAgentStore.getState().setAiMode(false);
    const offAgain = provider.getTheme().selectionColor;
    expect(offAgain).toBe(off);
  });
});
