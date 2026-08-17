import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { parseTokenId, ThemeStore, type TokenSetStatus } from '@repo/engine/tokens';
import { createStandaloneTokenStore } from '@repo/engine/testing';

const statusArbitrary = fc.constantFrom<TokenSetStatus>(
  'disabled',
  'reference-only',
  'enabled',
);

const priority: Readonly<Record<TokenSetStatus, number>> = {
  disabled: 0,
  'reference-only': 1,
  enabled: 2,
};

it.prop([fc.array(statusArbitrary, { minLength: 1, maxLength: 12 })])(
  'Theme capability union is independent of arbitrary Theme Group order',
  (statuses) => {
    const tokens = createStandaloneTokenStore();
    tokens.addSet({ id: 'set', name: 'Set', tokens: {} });
    const themes = new ThemeStore(tokens);

    statuses.forEach((status, index) => {
      const groupId = `group-${index}`;
      const themeId = `theme-${index}`;
      themes.createGroup({ id: groupId, name: `Group ${index}` });
      themes.createTheme({
        id: themeId,
        name: `Theme ${index}`,
        groupId,
        sets: [{ setId: 'set', status }],
      });
    });
    [...statuses.keys()].reverse().forEach((index) => {
      themes.selectTheme(`group-${index}`, `theme-${index}`);
    });

    const expected = statuses.reduce<TokenSetStatus>(
      (winner, status) => priority[status] > priority[winner] ? status : winner,
      'disabled',
    );
    expect(themes.getEffectiveSetStatuses().get('set')).toBe(expected);
  },
);

it.prop([
  fc.integer({ min: 1, max: 6 }),
  fc.array(
    fc.tuple(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 1 })),
    { maxLength: 40 },
  ),
])('arbitrary Theme selection sequences keep at most one active Theme per Group', (count, ops) => {
  const tokens = createStandaloneTokenStore();
  tokens.addSet({ id: 'set', name: 'Set', tokens: {} });
  const themes = new ThemeStore(tokens);
  for (let index = 0; index < count; index += 1) {
    const groupId = `group-${index}`;
    themes.createGroup({ id: groupId, name: `Group ${index}` });
    for (const themeIndex of [0, 1]) {
      themes.createTheme({
        id: `${groupId}-theme-${themeIndex}`,
        name: `Theme ${themeIndex}`,
        groupId,
        sets: [{ setId: 'set', status: themeIndex === 0 ? 'enabled' : 'disabled' }],
      });
    }
  }
  const expected = new Map<string, string>();
  for (const [groupHint, themeIndex] of ops) {
    const groupId = `group-${groupHint % count}`;
    const themeId = `${groupId}-theme-${themeIndex}`;
    themes.selectTheme(groupId, themeId);
    expected.set(groupId, themeId);
  }

  expect(themes.getActiveThemes()).toEqual(expected);
});

it.prop([
  fc.array(fc.tuple(statusArbitrary, statusArbitrary), {
    minLength: 1,
    maxLength: 8,
  }),
  statusArbitrary,
])('manual status edits clear active Themes and persist the visible snapshot', (pairs, override) => {
  const tokens = createStandaloneTokenStore();
  const themes = new ThemeStore(tokens);
  themes.createGroup({ id: 'group', name: 'Group' });
  pairs.forEach(([manual], index) => {
    const setId = `set-${index}`;
    tokens.addSet({ id: setId, name: `Set ${index}`, tokens: {} });
    tokens.setTokenSetStatus(setId, manual);
  });
  themes.createTheme({
    id: 'theme',
    name: 'Theme',
    groupId: 'group',
    sets: pairs.map(([, themed], index) => ({ setId: `set-${index}`, status: themed })),
  });
  themes.selectTheme('group', 'theme');
  const before = themes.getEffectiveSetStatuses();

  tokens.setTokenSetStatus('set-0', override);

  expect(themes.getActiveThemes()).toEqual(new Map());
  expect(themes.getEffectiveSetStatuses()).toEqual(
    new Map(
      pairs.map((_, index) => [
        `set-${index}`,
        index === 0 ? override : before.get(`set-${index}`)!,
      ]),
    ),
  );
});

it.prop([fc.boolean()])('Theme selection order never replaces Token Set cascade order', (reverse) => {
  const tokens = createStandaloneTokenStore();
  tokens.addSet({ id: 'early', name: 'Early', tokens: {} });
  tokens.addSet({ id: 'late', name: 'Late', tokens: {} });
  const earlyId = parseTokenId('early-token');
  const lateId = parseTokenId('late-token');
  tokens.setToken('early', earlyId, {
    id: earlyId,
    setId: 'early',
    path: 'same.path',
    name: 'same.path',
    type: 'number',
    value: { type: 'number', source: '1' },
  });
  tokens.setToken('late', lateId, {
    id: lateId,
    setId: 'late',
    path: 'same.path',
    name: 'same.path',
    type: 'fontFamily',
    value: { type: 'fontFamily', source: 'late' },
  });
  const themes = new ThemeStore(tokens);
  for (const groupId of ['a', 'b']) {
    themes.createGroup({ id: groupId, name: `Group ${groupId}` });
    themes.createTheme({
      id: `theme-${groupId}`,
      name: `Theme ${groupId}`,
      groupId,
      sets: [
        { setId: 'late', status: 'enabled' },
        { setId: 'early', status: 'enabled' },
      ],
    });
  }
  const order = reverse ? ['b', 'a'] : ['a', 'b'];
  order.forEach((groupId) => themes.selectTheme(groupId, `theme-${groupId}`));

  expect(tokens.getFlatContext().get('same.path')).toMatchObject({
    id: lateId,
    type: 'fontFamily',
  });
});
