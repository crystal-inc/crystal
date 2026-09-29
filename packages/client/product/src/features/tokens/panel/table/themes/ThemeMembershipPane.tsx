import { useState } from 'react';
import type { TokenSetStatus } from '@repo/engine/tokens';
import { SegmentedControl, type SegmentedControlOption } from '@repo/ui-kit/inputs/SegmentedControl';
import { useOrderedSets, useTokenSets } from '@/features/editor/core/tokens';
import { FolderRenameInput } from '../../../shared/components/FolderRenameInput';
import { computeSetCoverage } from '../../../shared/domain/coverage';
import { membershipOf } from '../../../shared/domain/themeMembership';
import { useTokenThemeManagement } from '../../../themes/hooks/useTokenThemeManagement';

const MEMBERSHIP_OPTIONS: readonly SegmentedControlOption<TokenSetStatus>[] = [
  { value: 'enabled', content: 'Included', title: 'Included — this Theme turns the Set on' },
  { value: 'reference-only', content: 'Reference', title: "Reference — the Set's tokens can be referenced, not applied" },
  { value: 'disabled', content: 'Off', title: 'Off — this Theme leaves the Set off' },
];

/** A quiet text action in the pane header. */
const HEADER_ACTION =
  'h-7 shrink-0 rounded-md px-2 text-label text-app-label-muted hover:bg-app-control-hover hover:text-foreground';

interface ThemeMembershipPaneProps {
  readonly themeId: string;
  readonly onClose: () => void;
}

/**
 * One Theme's Set membership (spec §6: "selecting a Theme shows its Set
 * membership"), in the Table's right pane: every Set in cascade order, with
 * Included / Reference / Off all one click away. Each change is written at once
 * as one undo step. The coverage badge says how many of the group's paths a Set
 * holds, where it holds fewer than all.
 *
 * The header also renames and deletes the Theme — the same commands (and the
 * same delete confirmation) as the Theme's menu in the Themes column, visible
 * here so neither is reachable only by a right click.
 */
export function ThemeMembershipPane({ themeId, onClose }: ThemeMembershipPaneProps) {
  const manage = useTokenThemeManagement();
  const [renaming, setRenaming] = useState(false);
  const orderedSets = useOrderedSets();
  const sets = useTokenSets();
  const theme = manage.themes.get(themeId);
  const group = theme ? manage.groups.find((candidate) => candidate.id === theme.groupId) : undefined;
  if (!theme || !group) return null;
  const coverage = computeSetCoverage(sets, group, manage.themes);
  const active = manage.activeThemes.get(group.id) === theme.id;

  return (
    // The floor is what one row needs — a short Set name, its count and the
    // 184px segment — so the pane fits the default 420px panel beside the
    // Sets/Themes column and only scrolls sideways when the panel is narrower.
    <section aria-label={`Sets in ${theme.name}`} className='flex min-w-[272px] flex-col px-3'>
      <div className='flex h-9 items-center justify-between gap-2'>
        {renaming ? (
          <div className='min-w-0 flex-1'>
            <FolderRenameInput
              label='Theme name'
              currentPath={theme.name}
              failureMessage='Could not rename the theme'
              parse={(value) => {
                const error = manage.themeNameError(group.id, value, theme.id);
                return error === null ? { ok: true, value: value.trim() } : { ok: false, error };
              }}
              onCommit={async (name) => {
                const ok = await manage.renameTheme(theme.id, name);
                if (ok) setRenaming(false);
                return ok;
              }}
              onCancel={() => setRenaming(false)}
            />
          </div>
        ) : (
          <div className='flex min-w-0 items-baseline gap-1.5'>
            <span className='truncate text-label font-medium text-foreground'>{theme.name}</span>
            <span className='truncate text-caption text-app-label-muted'>
              {group.name}
              {active ? ' · Active' : ''}
            </span>
          </div>
        )}
        <div className='flex shrink-0 items-center'>
          {renaming ? null : (
            <>
              <button
                type='button'
                aria-label={`Rename theme ${theme.name}`}
                onClick={() => setRenaming(true)}
                className={HEADER_ACTION}
              >
                Rename
              </button>
              <button
                type='button'
                aria-label={`Delete theme ${theme.name}`}
                onClick={() => void manage.deleteTheme(theme.id)}
                className={HEADER_ACTION}
              >
                Delete
              </button>
            </>
          )}
          <button type='button' onClick={onClose} className={HEADER_ACTION}>
            Back to tokens
          </button>
        </div>
      </div>
      {orderedSets.length === 0 ? (
        <p className='py-3 text-caption text-app-label-muted'>No sets yet</p>
      ) : (
        orderedSets.map((set) => {
          const status = membershipOf(theme, set.id);
          const covered = coverage.get(set.id);
          return (
            <div
              key={set.id}
              role='group'
              aria-label={set.name}
              className='flex items-center gap-2 border-b-[0.5px] border-[var(--panel-separator)] py-1.5'
            >
              <span className='min-w-0 flex-1 truncate text-label text-foreground'>{set.name}</span>
              {covered && covered.covered < covered.total ? (
                <span
                  className='shrink-0 text-caption text-app-label-muted'
                  title={`${covered.covered} of ${covered.total} paths in ${group.name}`}
                >
                  {covered.covered}/{covered.total}
                </span>
              ) : null}
              <div className='w-[184px] shrink-0'>
                <SegmentedControl
                  value={status}
                  onChange={(next) => {
                    if (next !== status) void manage.setMembership(theme.id, set.id, next);
                  }}
                  options={MEMBERSHIP_OPTIONS}
                />
              </div>
            </div>
          );
        })
      )}
      {manage.confirmDialog}
    </section>
  );
}
