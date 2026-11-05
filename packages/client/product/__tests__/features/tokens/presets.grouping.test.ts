import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { buildTokenSections } from '@/features/tokens/panel/domain/tokenSections';
import type { EffectiveTokenEntry } from '@/features/tokens/panel/domain/effectiveTokens';
import { insertStarterKit } from '@/features/tokens/shared/operations/starterKit';
import type { StarterKitId } from '@/features/tokens/shared/presets/types';

const SHADCN_COLOR_GROUPS = [
  'color.base',
  'color.card',
  'color.popover',
  'color.primary',
  'color.secondary',
  'color.muted',
  'color.accent',
  'color.destructive',
  'color.control',
  'color.chart',
  'color.sidebar',
  'color.sidebar.primary',
  'color.sidebar.accent',
];

async function withPreset(
  preset: StarterKitId,
  check: (doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>) => void,
) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `preset-groups-${preset}`,
  });
  try {
    expect(await insertStarterKit(doc, preset)).toEqual({ ok: true });
    check(doc);
  } finally {
    doc.destroy();
  }
}

function sections(doc: Awaited<ReturnType<typeof WorkspaceTesting.open>>) {
  const entries: EffectiveTokenEntry[] = [];
  for (const set of doc.tokenStore.getSets().values()) {
    if (doc.tokenStore.getTokenSetStatus(set.id) !== 'enabled') continue;
    for (const token of set.tokens.values())
      entries.push({
        token,
        setId: set.id,
        setName: set.name,
        applicable: true,
        inactiveReason: null,
        shadowedBy: null,
      });
  }
  return buildTokenSections(
    entries,
    '',
    doc.tokenStore.getFlatResolutionContext(),
  );
}

describe('preset dot-path grouping', () => {
  it('shows paired semantic shadcn color groups in both modes while keeping Core', async () => {
    await withPreset('shadcn', (doc) => {
      const [group] = doc.tokenStore.getTokenThemeGroups().values();
      expect(group).toBeDefined();
      for (const themeId of group!.themeIds) {
        doc.tokenStore.setActiveTokenTheme(group!.id, themeId);
        const grouped = sections(doc);
        const colors = grouped.find((section) => section.type === 'color')!;
        expect(colors.count).toBe(31);
        expect(colors.groups.map((block) => block.prefix)).toEqual(
          SHADCN_COLOR_GROUPS,
        );
        const primary = colors.groups.find(
          (block) => block.prefix === 'color.primary',
        )!;
        expect(primary.entries.map((entry) => entry.token.path)).toEqual([
          'color.primary.background',
          'color.primary.foreground',
        ]);
        expect(
          grouped.find((section) => section.type === 'borderRadius')?.count,
        ).toBe(8);
      }
    });
  });

  it.each([
    [
      'crystal-basics',
      [
        'palette.blue',
        'palette.gray',
        'spacing',
        'radius',
        'font.size',
        'typography',
      ],
    ],
    [
      'tailwind',
      [
        'color.red',
        'color.blue',
        'spacing',
        'radius',
        'font.size',
        'font.weight',
      ],
    ],
    ['radix', ['color.gray', 'color.blue']],
    ['shadcn', SHADCN_COLOR_GROUPS],
  ] as const)(
    'keeps %s groups complete and references resolvable across its modes',
    async (preset, expected) => {
      await withPreset(preset, (doc) => {
        const sets = [...doc.tokenStore.getSets().values()];
        for (const set of sets) {
          const paths = [...set.tokens.values()].map((token) => token.path);
          expect(new Set(paths).size).toBe(paths.length);
          expect(
            paths.every((path) =>
              path
                .split('.')
                .every((part) => part.length > 0 && part === part.trim()),
            ),
          ).toBe(true);
        }
        const [group] = doc.tokenStore.getTokenThemeGroups().values();
        const modes = group ? group.themeIds : [null];
        let previousPaths: string[] | undefined;
        for (const themeId of modes) {
          if (group && themeId)
            doc.tokenStore.setActiveTokenTheme(group.id, themeId);
          const enabled = [...doc.tokenStore.getEnabledPaths()].sort();
          if (previousPaths) expect(enabled).toEqual(previousPaths);
          previousPaths = enabled;
          expect(enabled.length).toBeGreaterThan(0);
          expect(
            enabled.flatMap((path) =>
              doc.tokenStore.resolve(path).kind === 'Resolved' ? [] : [path],
            ),
          ).toEqual([]);
          const prefixes = sections(doc).flatMap((section) =>
            section.groups.map((block) => block.prefix),
          );
          expect(prefixes).toEqual(expect.arrayContaining([...expected]));
        }
      });
    },
  );
});
