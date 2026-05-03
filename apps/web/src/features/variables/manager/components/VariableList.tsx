import { useState, useMemo, useCallback } from 'react';
import { Plus, ChevronDown, ChevronRight } from 'lucide-react';
import type { Variable, VariableType } from '@repo/engine/variables';
import type { ParseResult } from '@repo/ui-kit/hooks';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { useVariableSet, useUsageIndex } from '../../shared/hooks';
import { VARIABLE_TYPE_ORDER, VARIABLE_TYPE_LABELS } from '../../shared/constants';
import { VariableGroupHeader } from './VariableGroupHeader';
import { FolderRenameInput } from './FolderRenameInput';
import { VariableRow } from '../../shared/components/VariableRow';
import { hasCollapsedAncestor } from '../../shared/domain/pathUtils';
import { buildVariablesTree, type VariablesTreeNode } from './variablesTree';

interface VariableListProps {
  setId: string | null;
  onEditVariable?: (path: string) => void;
  onCreateVariable?: (type: VariableType) => void;
  onRenameVariable?: (path: string) => void;
  onDeleteVariable?: (path: string) => void;
  onRenameGroup?: (oldPath: string, newPath: string) => void;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
  searchQuery?: string;
  /** When true, only zero-usage variables are shown. */
  onlyUnused?: boolean;
}

const INDENT_BASE = 12;
const INDENT_STEP = 12;

export function VariableList({
  setId,
  onEditVariable,
  onCreateVariable,
  onRenameVariable,
  onDeleteVariable,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
  searchQuery = '',
  onlyUnused = false,
}: VariableListProps) {
  const set = useVariableSet(setId ?? '');
  const usageIndex = useUsageIndex();
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  // Default to showing every type group — user can hide empty ones via the
  // footer toggle if they want a tighter view.
  const [showEmpty, setShowEmpty] = useState(true);

  const lowerQuery = searchQuery.toLowerCase();

  const treesByType = useMemo(() => {
    if (!set) return new Map<VariableType, VariablesTreeNode[]>();

    const groups = new Map<VariableType, Array<[string, Variable]>>();
    for (const [path, variable] of Object.entries(set.variables)) {
      if (lowerQuery && !path.toLowerCase().includes(lowerQuery)) continue;
      if (onlyUnused && (usageIndex.get(path)?.total ?? 0) > 0) continue;
      const existing = groups.get(variable.type);
      if (existing) {
        existing.push([path, variable]);
      } else {
        groups.set(variable.type, [[path, variable]]);
      }
    }
    const trees = new Map<VariableType, VariablesTreeNode[]>();
    for (const [type, entries] of groups) {
      trees.set(type, buildVariablesTree(entries));
    }
    return trees;
  }, [set, lowerQuery, onlyUnused, usageIndex]);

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
      <div className="flex items-center justify-center flex-1 text-[11px] text-[var(--foreground-muted)]">
        No variable sets
      </div>
    );
  }

  // Non-empty sections first, then empty ones.
  const nonEmptyTypes = VARIABLE_TYPE_ORDER.filter((t) => treesByType.has(t));
  const emptyTypes = VARIABLE_TYPE_ORDER.filter((t) => !treesByType.has(t));
  const orderedTypes = nonEmptyTypes;

  const toggleType = (type: string, altKey: boolean) => {
    if (altKey) {
      setCollapsedTypes((prev) => {
        const visible = showEmpty ? VARIABLE_TYPE_ORDER : nonEmptyTypes;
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

  const visibleTypes = showEmpty ? [...orderedTypes, ...emptyTypes] : orderedTypes;

  // Only the "hide empty groups" mode can land here with nothing to render —
  // the default mode always has every type group visible.
  if (visibleTypes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2">
        <span className="text-[11px] text-[var(--foreground-muted)]">No variables in this set</span>
        <button
          type="button"
          onClick={() => onCreateVariable?.('color')}
          className="flex items-center gap-1 px-3 py-1.5 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          <Plus size={12} />
          Add Variable
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto">
        {visibleTypes.map((type) => {
          const tree = treesByType.get(type) ?? [];
          const leafCount = tree.reduce((n, node) => (node.kind === 'leaf' ? n + 1 : n), 0);
          const collapsed = collapsedTypes.has(type);

          return (
            <div key={type}>
              <VariableGroupHeader
                label={VARIABLE_TYPE_LABELS[type]}
                count={leafCount}
                collapsed={collapsed}
                onToggle={(e) => toggleType(type, e.altKey)}
                onAdd={() => onCreateVariable?.(type)}
              />
              {!collapsed && tree.length > 0 && (
                <TreeRows
                  type={type}
                  nodes={tree}
                  allPaths={set.variables}
                  collapsedFolders={collapsedFolders}
                  onToggleFolder={toggleFolder}
                  onEditVariable={onEditVariable}
                  onRenameVariable={onRenameVariable}
                  onDeleteVariable={onDeleteVariable}
                  onRenameGroup={onRenameGroup}
                  onDuplicateGroup={onDuplicateGroup}
                  onDeleteGroup={onDeleteGroup}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between px-3 py-2 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          onClick={() => onCreateVariable?.('color')}
          className="flex items-center gap-1 px-2 py-1 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          <Plus size={12} />
          Add Variable
        </button>
        <button
          type="button"
          onClick={() => setShowEmpty((v) => !v)}
          className="px-2 py-1 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          {showEmpty ? 'Hide empty groups' : 'Show empty groups'}
        </button>
      </div>
    </div>
  );
}

interface TreeRowsProps {
  type: VariableType;
  nodes: VariablesTreeNode[];
  /**
   * The full `setId`-scoped variables map. Used to validate folder rename
   * commits against collisions — paths outside the renamed group that would
   * collide with the new prefix abort the commit with an inline error.
   */
  allPaths: Record<string, Variable>;
  collapsedFolders: Set<string>;
  onToggleFolder: (key: string) => void;
  onEditVariable?: (path: string) => void;
  onRenameVariable?: (path: string) => void;
  onDeleteVariable?: (path: string) => void;
  onRenameGroup?: (oldPath: string, newPath: string) => void;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
}

function TreeRows({
  type,
  nodes,
  allPaths,
  collapsedFolders,
  onToggleFolder,
  onEditVariable,
  onRenameVariable,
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
              const wouldCollide = Object.keys(allPaths).some((p) => {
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
                onCommit={(newPath) => {
                  if (newPath !== oldPath) {
                    onRenameGroup?.(oldPath, newPath);
                  }
                  setRenamingFolder(null);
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
                className="flex items-center gap-1.5 w-full pr-3 py-1 text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors text-left"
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
            onClick={() => onEditVariable?.(node.path)}
            withContextMenu
            onRename={onRenameVariable}
            onDelete={onDeleteVariable}
            onDuplicateGroup={onDuplicateGroup}
            onDeleteGroup={onDeleteGroup}
          />
        );
      })}
    </div>
  );
}
