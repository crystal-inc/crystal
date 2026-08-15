import { useState } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import {
  useActiveThemes,
  useThemeGroups,
  useThemes,
  useVariableActions,
} from '@/features/editor/core/variables';
import { ManageModesModal } from '@/features/variables/modes/components/ManageModesModal';
import { runNotifiedAction } from '../../shared/domain/runNotifiedAction';

/** Sentinel for "this Theme Group has no active Theme". */
const NO_THEME = '';

/**
 * Themes, presented per Theme Group.
 *
 * One active Theme per Group, and Groups are independent — selecting in one
 * never disturbs another, which is what makes the effective Set statuses the
 * UNION of the active Themes. Every write goes through the canonical Theme
 * commands, so each lands as a single labeled undo entry.
 */
export function ThemesSection() {
  const groups = useThemeGroups();
  const themes = useThemes();
  const activeThemes = useActiveThemes();
  const { selectTheme, unselectTheme, renameThemeGroup, deleteThemeGroup } =
    useVariableActions();
  const [manageOpen, setManageOpen] = useState(false);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);

  return (
    <Section
      label='Themes'
      bodyClassName='px-3 pb-2 flex flex-col gap-1'
      action={
        // A TEXT action, not an add: this modal is where a Theme is created,
        // edited and deleted, so a `+` would name only a third of it.
        <button
          type='button'
          aria-label='Manage themes'
          title='Manage themes'
          className='h-5 px-1.5 rounded-md cursor-pointer text-caption text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors'
          onClick={() => setManageOpen(true)}
        >
          Manage
        </button>
      }
    >
      {groups.size === 0 ? (
        <p className='py-1 text-caption text-[var(--foreground-muted)]'>
          No Theme Groups yet
        </p>
      ) : (
        [...groups.values()].map((group) => {
          const groupThemes = group.themeIds.flatMap((themeId) => {
            const theme = themes.get(themeId);
            return theme ? [{ value: theme.id, label: theme.name }] : [];
          });

          if (renamingGroupId === group.id) {
            return (
              <GroupRenameInput
                key={`rename:${group.id}`}
                name={group.name}
                onCommit={async (next) => {
                  if (next && next !== group.name) {
                    await runNotifiedAction('rename the Theme Group', () =>
                      renameThemeGroup(group.id, next),
                    );
                  }
                  setRenamingGroupId(null);
                }}
              />
            );
          }

          return (
            <div key={group.id} className='flex items-center gap-2'>
              <ContextMenu>
                <ContextMenu.Trigger>
                  <button
                    type='button'
                    aria-label={`Theme group: ${group.name}`}
                    className='shrink-0 max-w-[40%] truncate text-left text-caption text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors'
                  >
                    {group.name}
                  </button>
                </ContextMenu.Trigger>
                <ContextMenu.Content>
                  <ContextMenu.Item
                    onSelect={() => setRenamingGroupId(group.id)}
                  >
                    Rename
                  </ContextMenu.Item>
                  <ContextMenu.Separator />
                  <ContextMenu.Item
                    destructive
                    onSelect={() =>
                      void runNotifiedAction('delete the Theme Group', () =>
                        deleteThemeGroup(group.id),
                      )
                    }
                  >
                    Delete
                  </ContextMenu.Item>
                </ContextMenu.Content>
              </ContextMenu>

              <Select
                value={activeThemes.get(group.id) ?? NO_THEME}
                onChange={(next) =>
                  void runNotifiedAction('switch Theme', () =>
                    next === NO_THEME
                      ? unselectTheme(group.id)
                      : selectTheme(group.id, next),
                  )
                }
                options={[{ value: NO_THEME, label: 'None' }, ...groupThemes]}
                aria-label={`${group.name} theme`}
                className='flex-1 min-w-0'
              />
            </div>
          );
        })
      )}

      <ManageModesModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </Section>
  );
}

function GroupRenameInput({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      aria-label='Theme group name'
      className='h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none'
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      {...bindings}
    />
  );
}
