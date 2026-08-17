/**
 * The advanced manager's DTCG JSON tab.
 *
 * The contract this file pins is that the tab is TOTAL over the Token paths a
 * user is allowed to author. Dotted paths are the product's grouping feature,
 * and nothing stops a Set from holding both `color.brand` and
 * `color.brand.hover` — but DTCG's nested tree cannot represent that pair,
 * because `brand` would have to be a token and a group at once.
 *
 * `tokensToDtcgJson` rejects such a Set, by design. What the tab must not do is
 * let that rejection escape as a render-time throw: `JsonView` builds its JSON
 * in a `useMemo`, so an unguarded throw takes out the whole manager, not just
 * the tab the user opened.
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, asserting what the
 * user sees.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import type { Token } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { JsonView } from '@/features/tokens/manager/components/JsonView';
import { renderWithDoc } from '../../_test-utils';
import { setTestToken } from '../../_tokenTestUtils';

const SET_ID = 'json-view-set';

function colorToken(path: string): Token {
  return {
    name: path,
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  } satisfies Token;
}

function seed(paths: readonly string[]) {
  return (doc: WorkspaceDoc) => {
    doc.tokenStore.addSet({ id: SET_ID, name: 'Core', tokens: {} });
    for (const path of paths) {
      setTestToken(doc.tokenStore, SET_ID, path, colorToken(path));
    }
  };
}

afterEach(cleanup);

describe('JsonView', () => {
  it('renders the DTCG tree for a Set whose paths nest cleanly', async () => {
    await renderWithDoc(<JsonView setId={SET_ID} />, {
      setup: seed(['color.brand', 'color.accent']),
    });

    const json = screen.getByText(/\$value/).textContent ?? '';
    expect(JSON.parse(json)).toEqual({
      color: {
        accent: { $value: '#ff0000', $type: 'color' },
        brand: { $value: '#ff0000', $type: 'color' },
      },
    });
  });

  it('reports the conflict instead of throwing when one path is a prefix of another', async () => {
    await renderWithDoc(<JsonView setId={SET_ID} />, {
      setup: seed(['color.brand', 'color.brand.hover']),
    });

    // The tab stays up and NAMES the pair, so the user can go fix one of them.
    expect(screen.getByText(/cannot be shown as DTCG JSON/i)).toBeTruthy();
    expect(screen.getByText('color.brand.hover')).toBeTruthy();
    expect(screen.getByText('color.brand')).toBeTruthy();
    // …and shows no JSON the user could mistake for a complete export.
    expect(screen.queryByText(/\$value/)).toBeNull();
  });

  /**
   * NOT covered here: two Tokens claiming the exact same path. `setToken`
   * rejects the second with `TokenNameConflict` and `addSet` drops both, so the
   * state is unreachable through the store's write API and there is no honest
   * way to drive it from a test. `JsonView` still guards the re-key, because
   * the store models a name conflict as a live LOOKUP result — which is only
   * meaningful if a merge can produce one — and dropping a Token from an
   * export the user copies out would be worse than refusing to render it.
   */

  it('keys the tree by Token path, not by Token id', async () => {
    await renderWithDoc(<JsonView setId={SET_ID} />, {
      setup: seed(['spacing.small']),
    });

    const json = screen.getByText(/\$value/).textContent ?? '';
    expect(Object.keys(JSON.parse(json))).toEqual(['spacing']);
  });
});
