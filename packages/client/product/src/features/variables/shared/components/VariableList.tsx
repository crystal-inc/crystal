import { useState, useMemo, useCallback } from 'react';
import { Plus, ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import type {
  MaterializedVariable,
  Variable,
  VariableId,
  VariableType,
} from '@repo/engine/variables';
import type { ParseResult } from '@repo/ui-kit/hooks';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { useOrderedSets, useVariableSet } from '@/features/editor/core/variables';
import { useUsageIndex } from '../hooks';
import {
  DEFAULT_CREATE_TOKEN_TYPE,
  TOKEN_TYPE_CATALOG,
  groupTokensByRegistryType,
  tokenTypeLabel,
} from '../domain/tokenTypeGroups';
import { VariableGroupHeader } from './VariableGroupHeader';
import { FolderRenameInput } from './FolderRenameInput';
import { VariableRow, type MoveToSetAction } from './VariableRow';
import { hasCollapsedAncestor } from '../domain/pathUtils';
import { buildVariablesTree, type VariablesTreeNode } from './variablesTree';
import { anchorBesideTrigger } from '@/shared/overlays/modalAnchor';

/** Trigger-relative point used to anchor the edit/create modal. */
type TriggerAnchor = { x: number; y: number };

interface VariableListProps {
  setId: string | null;
  onEditVariable?: (
    setId: string,
    variableId: VariableId,
    path: string,
    anchor?: TriggerAnchor,
  ) => void;
  onCreateVariable?: (type: VariableType, anchor?: TriggerAnchor) => void;
  onDeleteVariable?: (path: string) => void;
  /** Copy one Token beside itself, through the canonical duplicate command. */
  onDuplicateVariable?: (path: string) => void;
  /** Move one Token to another Set at the same path. Destinations are derived
   *  here from the canonical cascade order — the caller supplies only the
   *  command. */
  onMoveVariable?: (path: string, toSetId: string) => void;
  onRenameGroup?: (oldPath: string, newPath: string) => Promise<boolean>;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
  searchQuery?: string;
  /** When true, only zero-usage variables are shown. */
  onlyUnused?: boolean;
  /** When true, type groups with no variables are still rendered (with a
   *  `+` action). When false, only non-empty groups appear. Controlled at
   *  the manager-toolbar level. */
  showEmptyGroups?: boolean;
  /** When true, the "no variables" empty state shows only its message — its
   *  own "Add Variable" button is suppressed. The popover sets this because it
   *  already provides a persistent "New variable" button above the list, so a
   *  second add affordance would be redundant. */
  hideEmptyStateAdd?: boolean;
  /**
   * How each type-group header renders:
   *   - `'badge'` (default) — the manager / picker header (count + hover `+`).
   *   - `'section'` — the left-panel `Section` chrome (chevron after the label,
   *     always-visible `+`, subtle separators, no bordered box). The left
   *     variables panel uses this so it matches Pages / Layers / the right panel.
   */
  groupHeaderVariant?: 'badge' | 'section';
}

const INDENT_BASE = 12;
const INDENT_STEP = 12;

export function VariableList({
  setId,
  onEditVariable,
  onCreateVariable,
  onDeleteVariable,
  onDuplicateVariable,
  onMoveVariable,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
  searchQuery = '',
  onlyUnused = false,
  showEmptyGroups = true,
  hideEmptyStateAdd = false,
  groupHeaderVariant = 'badge',
}: VariableListProps) {
  const set = useVariableSet(setId ?? '');
  const orderedSets = useOrderedSets();
  const usageIndex = useUsageIndex();
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());

  const lowerQuery = searchQuery.toLowerCase();

  // One group per CONCRETE Token type, in the engine registry's order, via the
  // canonical partition — the catalog is the registry, never a hand-maintained
  // list and never the types that happen to be present, which is what keeps
  // empty groups discoverable. Filtering happens BEFORE grouping so a search
  // narrows the rows without changing which groups exist.
  const treesByGroup = useMemo(() => {
    const trees = new Map<VariableType, VariablesTreeNode[]>();
    if (!set) return trees;

    const matching: MaterializedVariable[] = [];
    for (const variable of set.variables.values()) {
      if (lowerQuery && !variable.path.toLowerCase().includes(lowerQuery)) continue;
      if (onlyUnused && (usageIndex.get(variable.path)?.total ?? 0) > 0) continue;
      matching.push(variable);
    }
    for (const group of groupTokensByRegistryType<MaterializedVariable>(matching)) {
      if (group.tokens.length === 0) continue;
      trees.set(
        group.type,
        buildVariablesTree(
          group.tokens.map((variable): [VariableId, string, Variable] => [
            variable.id,
            variable.path,
            variable,
          ]),
        ),
      );
    }
    return trees;
  }, [set, lowerQuery, onlyUnused, usageIndex]);

  // Move destinations: every OTHER Set, in canonical cascade order, paired
  // with the command so the two never travel apart.
  const moveToSet = useMemo<MoveToSetAction | undefined>(
    () =>
      onMoveVariable
        ? {
            targets: orderedSets
              .filter((candidate) => candidate.id !== setId)
              .map(({ id, name }) => ({ id, name })),
            onSelect: onMoveVariable,
          }
        : undefined,
    [onMoveVariable, orderedSets, setId],
  );

  const toggleFolder = useCallback((key: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  if (!setId || !set) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 gap-2 text-label text-[var(--foreground-muted)]">
        <span>No Token Sets</span>
        {!hideEmptyStateAdd && onCreateVariable && (
          <button
            type="button"
            onClick={(event) =>
              onCreateVariable(
                DEFAULT_CREATE_TOKEN_TYPE,
                anchorBesideTrigger(event.currentTarget),
              )
            }
            className="flex items-center gap-1 px-3 py-1.5 hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
          >
            <Plus size={12} />
            Add Token
          </button>
        )}
      </div>
    );
  }

  // Registry order throughout — an empty group keeps its registry POSITION
  // rather than being swept to the end, so the catalog reads the same however
  // much of it the document happens to use. The registry is exhaustive over
  // `VariableType` (pinned at compile time in the engine), so every Token has
  // a group here and this list is total over the data.
  const groupOrder: readonly VariableType[] = TOKEN_TYPE_CATALOG.map(
    (entry) => entry.type,
  );
  const visibleTypes: readonly VariableType[] = showEmptyGroups
    ? groupOrder
    : groupOrder.filter((key) => treesByGroup.has(key));

  const toggleType = (type: VariableType, altKey: boolean) => {
    if (altKey) {
      setCollapsedTypes((prev) => {
        const anyExpanded = visibleTypes.some((t) => !prev.has(t));
        return anyExpanded ? new Set(visibleTypes) : new Set();
      });
      return;
    }
    setCollapsedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  };

  // Only the "hide empty groups" mode can land here with nothing to render —
  // the default mode always has every type group visible.
  if (visibleTypes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2">
        <span className="text-label text-[var(--foreground-muted)]">No Tokens in this Set</span>
        {!hideEmptyStateAdd && (
          <button
            type="button"
            onClick={(e) => onCreateVariable?.(
                DEFAULT_CREATE_TOKEN_TYPE,
                anchorBesideTrigger(e.currentTarget),
              )}
            className="flex items-center gap-1 px-3 py-1.5 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
          >
            <Plus size={12} />
            Add Token
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {visibleTypes.map((type) => {
        const tree = treesByGroup.get(type) ?? [];
        // Count is still computed (the badge variant / manager surfaces it); the
        // section variant deliberately does NOT show it in the UI.
        const leafCount = tree.reduce((n, node) => (node.kind === 'leaf' ? n + 1 : n), 0);
        const collapsed = collapsedTypes.has(type);

        const rows =
          tree.length > 0 ? (
            <TreeRows
              setId={setId}
              type={type}
              nodes={tree}
              allPaths={set.variables}
              collapsedFolders={collapsedFolders}
              onToggleFolder={toggleFolder}
              onEditVariable={onEditVariable}
              onDeleteVariable={onDeleteVariable}
              onDuplicateVariable={onDuplicateVariable}
              moveToSet={moveToSet}
              onRenameGroup={onRenameGroup}
              onDuplicateGroup={onDuplicateGroup}
              onDeleteGroup={onDeleteGroup}
            />
          ) : null;

        // Section variant — matches the rest of the left panel (Pages / Layers)
        // and the right panel: chevron AFTER the label, an ALWAYS-visible `+`,
        // subtle separators, no bordered box. Collapse stays controlled here
        // (no alt-click-collapse-all in this variant — consistent with the
        // other left-panel sections, which don't offer it either).
        if (groupHeaderVariant === 'section') {
          return (
            <Section
              key={type}
              label={tokenTypeLabel(type)}
              open={!collapsed}
              onOpenChange={() => toggleType(type, false)}
              bodyClassName="pb-1"
              action={
                <SectionAddButton
                  label={`Add ${tokenTypeLabel(type)} token`}
                  onClick={(e) =>
                    onCreateVariable?.(type, anchorBesideTrigger(e.currentTarget))
                  }
                />
              }
            >
              {rows}
            </Section>
          );
        }

        // Badge variant — the manager / picker header (count + hover `+`).
        return (
          <div key={type}>
            <VariableGroupHeader
              label={tokenTypeLabel(type)}
              count={leafCount}
              collapsed={collapsed}
              onToggle={(e) => toggleType(type, e.altKey)}
              onAdd={(e) =>
                onCreateVariable?.(type, anchorBesideTrigger(e.currentTarget))
              }
            />
            {!collapsed && rows}
          </div>
        );
      })}
    </div>
  );
}

interface TreeRowsProps {
  setId: string;
  /** Group key — a concrete registry `VariableType`; used only to
   *  namespace folder-collapse state, so a plain string is sufficient. */
  type: string;
  nodes: VariablesTreeNode[];
  /**
   * The full `setId`-scoped variables map. Used to validate folder rename
   * commits against collisions — paths outside the renamed group that would
   * collide with the new prefix abort the commit with an inline error.
   */
  allPaths: ReadonlyMap<VariableId, Variable>;
  collapsedFolders: Set<string>;
  onToggleFolder: (key: string) => void;
  onEditVariable?: (
    setId: string,
    variableId: VariableId,
    path: string,
    anchor?: TriggerAnchor,
  ) => void;
  onDeleteVariable?: (path: string) => void;
  /** Copy one Token beside itself, through the canonical duplicate command. */
  onDuplicateVariable?: (path: string) => void;
  moveToSet?: MoveToSetAction | undefined;
  onRenameGroup?: (oldPath: string, newPath: string) => Promise<boolean>;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
}

function TreeRows({
  setId,
  type,
  nodes,
  allPaths,
  collapsedFolders,
  onToggleFolder,
  onEditVariable,
  onDeleteVariable,
  onDuplicateVariable,
  moveToSet,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
}: TreeRowsProps) {
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  // A node is hidden when any strict ancestor folder is collapsed. Folder keys
  // are scoped by type so collapse state doesn't leak across type sections
  // that happen to share a path prefix.
  const folderKey = (path: string) => `${type}::${path}`;

  // Reduce `collapsedFolders` (typed-keys) to a plain set of collapsed paths
  // for this type so the pathUtils helper can consume it.
  const collapsedPaths = useMemo(() => {
    const prefix = `${type}::`;
    const set = new Set<string>();
    for (const key of collapsedFolders) {
      if (key.startsWith(prefix)) set.add(key.slice(prefix.length));
    }
    return set;
  }, [collapsedFolders, type]);

  const visible = nodes.filter((node) => {
    const path = node.kind === 'folder' ? node.path : node.parentPath;
    if (!path) return true;
    // For leaves, `parentPath` itself being collapsed hides them; for folders
    // only STRICT ancestors count (a folder doesn't hide itself).
    if (node.kind === 'leaf' && collapsedPaths.has(path)) return false;
    return !hasCollapsedAncestor(path, collapsedPaths, '.');
  });

  return (
    <div className="py-1">
      {visible.map((node) => {
        if (node.kind === 'folder') {
          if (renamingFolder === node.path) {
            const oldPath = node.path;
            const parse: (input: string) => ParseResult<string> = (input) => {
              const trimmed = input.trim();
              // Empty is rejected — surface inline so the user can fix it.
              if (trimmed.length === 0) {
                return { ok: false, error: 'Name cannot be empty' };
              }
              // No-op rename — accept silently; the commit guard below
              // skips the actual rename when newPath === oldPath.
              if (trimmed === oldPath) return { ok: true, value: trimmed };
              // Collision: any existing path NOT in the renamed group that
              // would land in the new group's namespace.
              const wouldCollide = [...allPaths.values()].some((variable) => {
                const p = variable.path ?? variable.name;
                const inOldGroup = p === oldPath || p.startsWith(oldPath + '.');
                if (inOldGroup) return false;
                return p === trimmed || p.startsWith(trimmed + '.');
              });
              if (wouldCollide) {
                return {
                  ok: false,
                  error: `Variables already exist under "${trimmed}"`,
                };
              }
              return { ok: true, value: trimmed };
            };
            return (
              <FolderRenameInput
                key={`folder-rename:${oldPath}`}
                currentPath={oldPath}
                parse={parse}
                onCommit={async (newPath) => {
                  const succeeded =
                    newPath === oldPath ||
                    (await (onRenameGroup?.(oldPath, newPath) ?? Promise.resolve(true)));
                  if (succeeded) setRenamingFolder(null);
                  return succeeded;
                }}
                onCancel={() => setRenamingFolder(null)}
              />
            );
          }
          const key = folderKey(node.path);
          const isCollapsed = collapsedFolders.has(key);
          const Chevron = isCollapsed ? ChevronRight : ChevronDown;
          return (
            <RenameDuplicateDeleteMenu
              key={`folder:${node.path}`}
              onRename={() => setRenamingFolder(node.path)}
              onDuplicate={() => onDuplicateGroup?.(node.path)}
              onDelete={() => onDeleteGroup?.(node.path)}
            >
              <button
                type="button"
                onClick={() => onToggleFolder(key)}
                style={{ paddingLeft: INDENT_BASE + INDENT_STEP * node.level }}
                className="flex items-center gap-1.5 w-full pr-3 py-1 text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors text-left"
              >
                <Chevron size={10} />
                <span className="truncate">{node.label}</span>
              </button>
            </RenameDuplicateDeleteMenu>
          );
        }

        return (
          <VariableRow
            key={node.path}
            path={node.path}
            variable={node.variable}
            variant="row"
            paddingLeft={INDENT_BASE + INDENT_STEP * node.level + 10}
            onEdit={(e) =>
              onEditVariable?.(
                setId,
                node.variableId,
                node.path,
                e ? anchorBesideTrigger(e.currentTarget) : undefined,
              )
            }
            withContextMenu
            onDelete={onDeleteVariable}
            onDuplicate={onDuplicateVariable}
            moveToSet={moveToSet}
          />
        );
      })}
    </div>
  );
}
