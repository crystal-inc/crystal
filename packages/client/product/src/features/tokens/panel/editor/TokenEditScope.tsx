import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { useMemo } from 'react';
import type { TokenId } from '@repo/engine/tokens';
import {
  useTokenSets,
  useTokenThemeGroups,
  useTokenThemes,
  useTokenVersion,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { tokenAffectsSnapshot } from '../domain/tokenThemeImpact';

/** Source and effect are visible before a shared value is changed. */
export function TokenEditScope({
  tokenId,
  setId,
  compact = false,
}: {
  readonly tokenId: TokenId;
  readonly setId: string;
  readonly compact?: boolean;
}) {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  const sets = useTokenSets();
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const affected = useMemo(() => {
    if (themes.size === 0)
      return tokenAffectsSnapshot(
        tokenId,
        doc.tokenStore.getResolutionSnapshot(),
      )
        ? ['Current configuration']
        : [];
    const names: string[] = [];
    for (const group of groups.values()) {
      for (const id of group.themeIds) {
        const theme = themes.get(id);
        if (!theme) continue;
        const snapshot = doc.tokenStore.getResolutionSnapshot({
          themeOverrides: { [group.id]: theme.id },
        });
        if (tokenAffectsSnapshot(tokenId, snapshot))
          names.push(
            groups.size > 1 && group.id !== UNGROUPED_TOKEN_THEME_GROUP_ID
              ? `${group.name} · ${theme.name}`
              : theme.name,
          );
      }
    }
    return names;
    // Snapshots read the document and live preview at this version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, version, themes, groups, tokenId]);
  const impact =
    affected.length === 0
      ? 'No active tokens in these themes'
      : new Intl.ListFormat('en', {
          style: 'long',
          type: 'conjunction',
        }).format(affected);
  return (
    <dl
      className={
        compact
          ? 'flex flex-col gap-0.5 text-caption text-app-label-muted'
          : 'flex flex-col gap-2 rounded-md bg-app-tile p-2 text-caption'
      }
    >
      <div className='flex flex-wrap justify-between gap-x-2 gap-y-0.5'>
        <dt className='text-app-label-muted'>Stored in set</dt>
        <dd className='min-w-0 break-words'>
          {sets.get(setId)?.name ?? 'Deleted set'}
        </dd>
      </div>
      <div className='flex flex-col gap-0.5'>
        <dt className='text-app-label-muted'>Changes affect</dt>
        <dd aria-label='Changes affect' className='break-words'>
          {impact}
        </dd>
        {groups.size > 1 ? (
          <dd className='text-app-label-muted'>
            With other theme groups unchanged
          </dd>
        ) : null}
      </div>
    </dl>
  );
}
