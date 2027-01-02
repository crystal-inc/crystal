import { useState } from 'react';
import type { TokenSetStatus } from '@repo/engine/tokens';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '@repo/ui-kit/inputs/SegmentedControl';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useOrderedSets, useTokenSets } from '@/features/editor/core/tokens';
import { HEADER_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { FolderRenameInput } from '../../../shared/components/FolderRenameInput';
import { computeSetCoverage } from '../../../shared/domain/coverage';
import { membershipOf } from '../../../shared/domain/themeMembership';
import { useTokenThemeManagement } from '../../../themes/hooks/useTokenThemeManagement';
import { FORM_SEGMENTS_CLASS } from '@/shared/components/form/fields';

const MEMBERSHIP_OPTIONS: readonly SegmentedControlOption<TokenSetStatus>[] = [
  {
    value: 'enabled',
    content: 'Included',
    tooltipDescription: 'Included: this Theme turns the Set on',
  },
  {
    value: 'reference-only',
    content: 'Reference',
    tooltipDescription:
      "Reference: the Set's tokens can be referenced, not applied",
  },
  {
    value: 'disabled',
    content: 'Off',
    tooltipDescription: 'Off: this Theme leaves the Set off',
  },
];

/** A quiet text action in the pane header. */
const HEADER_ACTION = `${HEADER_BUTTON_CLASS_NAME} px-2 text-label font-medium text-app-label-muted`;

interface ThemeMembershipPaneProps {
  readonly registerFlush?: (flush: () => Promise<boolean>) => () => void;
  readonly themeId: string;
  readonly onClose?: () => void;
}

/**
 * One Theme's Set membership (spec §6: "selecting a Theme shows its Set
 * membership"), in the Table's right pane: every Set in cascade order, with
 * Included / Reference / Off all one click away. Each change is written at once
 * as one undo step. The coverage badge says how many of the group's paths a Set
 * holds, where it holds fewer than all.
 *
 * The header also renames and deletes the Theme: the same commands (and the
 * same delete confirmation) as the Theme's menu in the Themes column, visible
 * here so neither is reachable only by a right click.
 */
export function ThemeMembershipPane({
  themeId,
  registerFlush,
  onClose,
}: ThemeMembershipPaneProps) {
  const manage = useTokenThemeManagement();
  const [renaming, setRenaming] = useState(false);
  const orderedSets = useOrderedSets();
  const sets = useTokenSets();
  const theme = manage.themes.get(themeId);
  const group = theme
    ? manage.groups.find((candidate) => candidate.id === theme.groupId)
    : undefined;
  if (!theme || !group) return null;
  const coverage = computeSetCoverage(sets, group, manage.themes);
  const active = manage.activeThemes.get(group.id) === theme.id;
  const groupLabel =
    group.id === UNGROUPED_TOKEN_THEME_GROUP_ID ? 'No group' : group.name;

  return (
    <section
      aria-label={`Sets in ${theme.name}`}
      className='flex w-full min-w-0 flex-col gap-4'
    >
      <div className='flex flex-wrap items-start justify-between gap-x-3 gap-y-3'>
        {renaming ? (
          <div className='min-w-0 flex-1'>
            <FolderRenameInput
              appearance='panel'
              registerFlush={registerFlush}
              label='Theme name'
              currentPath={theme.name}
              failureMessage='Could not rename the theme'
              parse={(value) => {
                const error = manage.themeNameError(group.id, value, theme.id);
                return error === null
                  ? { ok: true, value: value.trim() }
                  : { ok: false, error };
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
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <span className='truncate text-label font-medium text-foreground'>
              {theme.name}
            </span>
            <span className='truncate text-caption text-app-label-muted'>
              {groupLabel}
              {active ? ' · Active' : ''}
            </span>
          </div>
        )}
        <div className='flex shrink-0 items-center gap-1'>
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
          {onClose ? (
            <button type='button' onClick={onClose} className={HEADER_ACTION}>
              Back to tokens
            </button>
          ) : null}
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
              className='flex min-w-0 flex-col gap-1.5'
            >
              <div className='flex min-w-0 items-center gap-3'>
                <span className='min-w-0 flex-1 truncate text-label text-foreground'>
                  {set.name}
                </span>
                {covered && covered.covered < covered.total ? (
                  <Tooltip
                    description={`${covered.covered} of ${covered.total} paths in ${groupLabel}`}
                  >
                    <span className='shrink-0 text-caption text-app-label-muted'>
                      {covered.covered}/{covered.total}
                    </span>
                  </Tooltip>
                ) : null}
              </div>
              <div className='w-full min-w-0'>
                <SegmentedControl
                  className={FORM_SEGMENTS_CLASS}
                  value={status}
                  onChange={(next) => {
                    if (next !== status)
                      void manage.setMembership(theme.id, set.id, next);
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
