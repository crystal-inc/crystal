import { useState, useMemo, useCallback } from 'react';
import { Plus, ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import type { Variable, VariableId, VariableType } from '@repo/engine/variables';
import type { ParseResult } from '@repo/ui-kit/hooks';
import { Section } from '@repo/ui-kit/layout/Section';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { useVariableSet } from '@/features/editor/core/variables';
import { useUsageIndex } from '../hooks';
import {
  VARIABLE_TYPE_ORDER,
  VARIABLE_TYPE_LABELS,
  GENERAL_GROUP_ORDER,
  GENERAL_GROUP_LABELS,
  GENERAL_GROUP_OF_TYPE,
  GENERAL_CREATE_TYPE,
} from '../constants';
import { VariableGroupHeader } from './VariableGroupHeader';
import { FolderRenameInput } from './FolderRenameInput';
import { VariableRow } from './VariableRow';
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
  /**
   * Grouping granularity:
   *   - `'type'` (default) — one group per concrete `VariableType` (manager / picker).
   *   - `'general'` — collapse types into their broad create-funnel buckets
   *     (Color / Number / Boolean / Combination / Option / Asset / String). The
   *     simple panel uses this; variable storage is UNCHANGED, display only.
   */
  groupBy?: 'type' | 'general';
}

const INDENT_BASE = 12;
const INDENT_STEP = 12;

export function VariableList({
  setId,
  onEditVariable,
  onCreateVariable,
  onDeleteVariable,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
  searchQuery = '',
  onlyUnused = false,
  showEmptyGroups = true,
  hideEmptyStateAdd = false,
  groupHeaderVariant = 'badge',
  groupBy = 'type',
}: VariableListProps) {
  const set = useVariableSet(setId ?? '');
  const usageIndex = useUsageIndex();
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());

  const lowerQuery = searchQuery.toLowerCase();

  // Grouping axis — concrete type (manager / picker) vs general bucket (panel).
  const groupOrder: readonly string[] =
    groupBy === 'general' ? GENERAL_GROUP_ORDER : VARIABLE_TYPE_ORDER;
  const labelOf = (key: string): string =>
    groupBy === 'general'
      ? (GENERAL_GROUP_LABELS[key] ?? VARIABLE_TYPE_LABELS[key as VariableType] ?? key)
      : (VARIABLE_TYPE_LABELS[key as VariableType] ?? key);
  /** Concrete type the group's `+` seeds the create modal with. */
  const createTypeOf = (key: string): VariableType =>
    groupBy === 'general'
      ? (GENERAL_CREATE_TYPE[key] ?? (key as VariableType))
      : (key as VariableType);

  const treesByGroup = useMemo(() => {
    if (!set) return new Map<string, VariablesTreeNode[]>();

    const groups = new Map<string, Array<[VariableId, string, Variable]>>();
    for (const variable of set.variables.values()) {
      if (!variable.id) throw new Error('Canonical variable is missing its ID');
      const path = variable.path ?? variable.name;
      if (lowerQuery && !path.toLowerCase().includes(lowerQuery)) continue;
      if (onlyUnused && (usageIndex.get(path)?.total ?? 0) > 0) continue;
      const key =
        groupBy === 'general'
          ? (GENERAL_GROUP_OF_TYPE[variable.type] ?? variable.type)
          : variable.type;
      const existing = groups.get(key);
      if (existing) {
        existing.push([variable.id, path, variable]);
      } else {
        groups.set(key, [[variable.id, path, variable]]);
      }
    }
    const trees = new Map<string, VariablesTreeNode[]>();
    for (const [key, entries] of groups) {
      trees.set(key, buildVariablesTree(entries));
    }
    return trees;
  }, [set, lowerQuery, onlyUnused, usageIndex, groupBy]);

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
        <span>No variable sets</span>
        {!hideEmptyStateAdd && onCreateVariable && (
          <button
            type="button"
            onClick={(event) =>
              onCreateVariable('color', anchorBesideTrigger(event.currentTarget))
            }
            className="flex items-center gap-1 px-3 py-1.5 hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
          >
            <Plus size={12} />
            Add Variable
          </button>
        )}
      </div>
    );
  }

  // Non-empty groups first (in order), then — only when showing empty groups —
  // the empty ones. General grouping can yield a key outside `groupOrder` (the
  // rare `dimension` / `other` fallbacks); append those so they never vanish.
  const orderedNonEmpty = groupOrder.filter((k) => treesByGroup.has(k));
  const extraNonEmpty = [...treesByGroup.keys()].filter((k) => !groupOrder.includes(k));
  const nonEmptyTypes: string[] = [...orderedNonEmpty, ...extraNonEmpty];
  const emptyTypes = groupOrder.filter((k) => !treesByGroup.has(k));
  const orderedTypes = nonEmptyTypes;

  const toggleType = (type: string, altKey: boolean) => {
    if (altKey) {
      setCollapsedTypes((prev) => {
        const visible: string[] = showEmptyGroups ? [...groupOrder] : nonEmptyTypes;
        const anyExpanded = visible.some((t) => !prev.has(t));
        return anyExpanded ? new Set(visible) : new Set();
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

  const visibleTypes = showEmptyGroups ? [...orderedTypes, ...emptyTypes] : orderedTypes;

  // Only the "hide empty groups" mode can land here with nothing to render —
  // the default mode always has every type group visible.
  if (visibleTypes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2">
        <span className="text-label text-[var(--foreground-muted)]">No variables in this set</span>
        {!hideEmptyStateAdd && (
          <button
            type="button"
            onClick={(e) => onCreateVariable?.('color', anchorBesideTrigger(e.currentTarget))}
            className="flex items-center gap-1 px-3 py-1.5 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
          >
            <Plus size={12} />
            Add Variable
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
              label={labelOf(type)}
              open={!collapsed}
              onOpenChange={() => toggleType(type, false)}
              bodyClassName="pb-1"
              action={
                <SectionAddButton
                  label={`Add ${labelOf(type)} variable`}
                  onClick={(e) =>
                    onCreateVariable?.(createTypeOf(type), anchorBesideTrigger(e.currentTarget))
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
              label={labelOf(type)}
              count={leafCount}
              collapsed={collapsed}
              onToggle={(e) => toggleType(type, e.altKey)}
              onAdd={(e) =>
                onCreateVariable?.(createTypeOf(type), anchorBesideTrigger(e.currentTarget))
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
  /** Group key — a concrete `VariableType` or a general bucket key; used only to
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
          />
        );
      })}
    </div>
  );
}
