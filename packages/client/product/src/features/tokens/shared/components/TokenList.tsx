import { useState, useMemo, useCallback } from 'react';
import { Plus, ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import type {
  MaterializedToken,
  Token,
  TokenId,
  TokenType,
} from '@repo/engine/tokens';
import type { ParseResult } from '@repo/ui-kit/hooks';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { useOrderedSets, useTokenSet } from '@/features/editor/core/tokens';
import { useAppliedTokenPaths, useUsageIndex } from '../hooks';
import {
  DEFAULT_CREATE_TOKEN_TYPE,
  TOKEN_TYPE_CATALOG,
  groupTokensByRegistryType,
  tokenTypeLabel,
} from '../domain/tokenTypeGroups';
import { TokenGroupHeader } from './TokenGroupHeader';
import { FolderRenameInput } from './FolderRenameInput';
import { TokenRow, type MoveToSetAction } from './TokenRow';
import { hasCollapsedAncestor } from '../domain/pathUtils';
import {
  buildTokensTree,
  groupTokensTreeIntoBands,
  type TokensTreeNode,
} from './tokensTree';
import { menuItemClassName } from '@/shared/app-shell';
import { TOKEN_TYPE_ICONS } from '../domain/tokenTypeIcons';
import { anchorBesideTrigger } from '@/shared/overlays/modalAnchor';

/** Trigger-relative point used to anchor the edit/create modal. */
type TriggerAnchor = { x: number; y: number };

interface TokenListProps {
  setId: string | null;
  onEditToken?: (
    setId: string,
    tokenId: TokenId,
    path: string,
    anchor?: TriggerAnchor,
  ) => void;
  /** `prefix` names the group the Token joins, when a folder's `+` opened it. */
  onCreateToken?: (
    type: TokenType,
    anchor?: TriggerAnchor,
    prefix?: string,
  ) => void;
  onDeleteToken?: (path: string) => void;
  /** Copy one Token beside itself, through the canonical duplicate command. */
  onDuplicateToken?: (path: string) => void;
  /** Move one Token to another Set at the same path. Destinations are derived
   *  here from the canonical cascade order — the caller supplies only the
   *  command. */
  onMoveToken?: (path: string, toSetId: string) => void;
  onRenameGroup?: (oldPath: string, newPath: string) => Promise<boolean>;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
  searchQuery?: string;
  /** When true, only zero-usage tokens are shown. */
  onlyUnused?: boolean;
  /** When true, type groups with no tokens are still rendered (with a
   *  `+` action). When false, only non-empty groups appear. Controlled at
   *  the manager-toolbar level. */
  showEmptyGroups?: boolean;
  /**
   * How each type-group header renders:
   *   - `'badge'` (default) — the manager / picker header (count + hover `+`).
   *   - `'section'` — the left-panel `Section` chrome (chevron after the label,
   *     always-visible `+`, no bordered box, no separator rule). The left
   *     tokens panel uses this so it matches Pages / Layers / the right panel.
   */
  groupHeaderVariant?: 'badge' | 'section';
}

/**
 * Where a row's TEXT begins, in pixels: the menu item's own `px-2`, then the
 * type icon (`size-3.5`) and the row's `gap-2.5` past it.
 *
 * A type row leads with an icon and the rows beneath it do not, so matching the
 * BUTTON edges would leave their words starting in two different columns. The
 * buttons do all start together — each is full-width and this is padding inside
 * it, so the hover surface is the whole row at every depth — and it is the text
 * that is lined up.
 */
const TEXT_ORIGIN = 8 + 14 + 10;

/** One level of nesting, matching the sidebar's own `ml-2`. */
const INDENT_STEP = 8;

/** Stable empty map for the no-Set state, so `TreeRows` never sees `undefined`. */
const EMPTY_TOKENS: ReadonlyMap<TokenId, Token> = new Map();

export function TokenList({
  setId,
  onEditToken,
  onCreateToken,
  onDeleteToken,
  onDuplicateToken,
  onMoveToken,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
  searchQuery = '',
  onlyUnused = false,
  showEmptyGroups = true,
  groupHeaderVariant = 'badge',
}: TokenListProps) {
  const set = useTokenSet(setId ?? '');
  const orderedSets = useOrderedSets();
  const usageIndex = useUsageIndex();
  // Once for the whole list — every chip is answered from this one Set.
  const appliedPaths = useAppliedTokenPaths();
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());

  const lowerQuery = searchQuery.toLowerCase();

  // One group per CONCRETE Token type, in the engine registry's order, via the
  // canonical partition — the catalog is the registry, never a hand-maintained
  // list and never the types that happen to be present, which is what keeps
  // empty groups discoverable. Filtering happens BEFORE grouping so a search
  // narrows the rows without changing which groups exist.
  const treesByGroup = useMemo(() => {
    const trees = new Map<TokenType, TokensTreeNode[]>();
    if (!set) return trees;

    const matching: MaterializedToken[] = [];
    for (const token of set.tokens.values()) {
      if (lowerQuery && !token.path.toLowerCase().includes(lowerQuery)) continue;
      if (onlyUnused && (usageIndex.get(token.path)?.total ?? 0) > 0) continue;
      matching.push(token);
    }
    for (const group of groupTokensByRegistryType<MaterializedToken>(matching)) {
      if (group.tokens.length === 0) continue;
      trees.set(
        group.type,
        buildTokensTree(
          group.tokens.map((token): [TokenId, string, Token] => [
            token.id,
            token.path,
            token,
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
      onMoveToken
        ? {
            targets: orderedSets
              .filter((candidate) => candidate.id !== setId)
              .map(({ id, name }) => ({ id, name })),
            onSelect: onMoveToken,
          }
        : undefined,
    [onMoveToken, orderedSets, setId],
  );

  const toggleFolder = useCallback((key: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // NOTE: no early return for "there is no Set yet". Spec §10.1 keeps empty
  // groups visible "so a new user can discover the available Token types", and
  // a day-zero document (§5.4) has ZERO Sets — that new user is looking at
  // exactly this state. Each group's `+` still creates: saving the first Token
  // with no Set selected lazily creates `Global` in the same workspace action.

  // Registry order throughout — an empty group keeps its registry POSITION
  // rather than being swept to the end, so the catalog reads the same however
  // much of it the document happens to use. The registry is exhaustive over
  // `TokenType` (pinned at compile time in the engine), so every Token has
  // a group here and this list is total over the data.
  const groupOrder: readonly TokenType[] = TOKEN_TYPE_CATALOG.map(
    (entry) => entry.type,
  );
  const visibleTypes: readonly TokenType[] = showEmptyGroups
    ? groupOrder
    : groupOrder.filter((key) => treesByGroup.has(key));

  const toggleType = (type: TokenType, altKey: boolean) => {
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
  // the default mode always has every type group visible, so this is the ONE
  // state with no group `+` of its own and it carries its own add affordance.
  if (visibleTypes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2">
        <span className="text-label text-[var(--foreground-muted)]">
          {set ? 'No Tokens in this Set' : 'No Token Sets yet'}
        </span>
        <button
          type="button"
          onClick={(e) => onCreateToken?.(
              DEFAULT_CREATE_TOKEN_TYPE,
              anchorBesideTrigger(e.currentTarget),
            )}
          className="flex items-center gap-1 px-3 py-1.5 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          <Plus size={12} />
          Add Token
        </button>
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
          setId !== null && tree.length > 0 ? (
            <TreeRows
              setId={setId}
              type={type}
              nodes={tree}
              allPaths={set?.tokens ?? EMPTY_TOKENS}
              collapsedFolders={collapsedFolders}
              appliedPaths={appliedPaths}
              onToggleFolder={toggleFolder}
              onEditToken={onEditToken}
              onDeleteToken={onDeleteToken}
              onDuplicateToken={onDuplicateToken}
              onCreateToken={onCreateToken}
              moveToSet={moveToSet}
              onRenameGroup={onRenameGroup}
              onDuplicateGroup={onDuplicateGroup}
              onDeleteGroup={onDeleteGroup}
            />
          ) : null;

        // Section variant — matches the rest of the left panel (Pages / Layers)
        // and the right panel: chevron AFTER the label, an ALWAYS-visible `+`,
        // no bordered box, and no separator rule: the panel stacks one section
        // per registry type, so a hairline under each would read as a ladder
        // rather than as grouping. Collapse stays controlled here (no
        // alt-click-collapse-all in this variant — consistent with the other
        // left-panel sections, which don't offer it either).
        if (groupHeaderVariant === 'section') {
          return (
            // The panel stacks seventeen of these, most of them empty, so a
            // type group is a ROW in the shell's menu vocabulary rather than a
            // section of its own: same height, ink and hover as the sidebar's
            // folders, and its chevron after the label like every other
            // disclosure in the product.
            <div key={type}>
              {/* The toggle spans the WHOLE row, so hovering anywhere in it
               *  lights the row rather than just the words. The `+` floats over
               *  its trailing edge: the dashboard can keep its plus inside the
               *  trigger because there it is decoration, but this one is an
               *  action and a button cannot live in a button. */}
              <div className="group relative">
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  onClick={() => toggleType(type, false)}
                  // The shell menu's own voice, unmodified — the same ink and
                  // size the dashboard's navigation speaks in. `pr-8` keeps a
                  // long label from running under the action.
                  className={menuItemClassName(
                    'interactive',
                    'w-full cursor-pointer pr-8',
                  )}
                >
                  {/* Leading, decorative, and sized by the menu row itself —
                   *  the same shape the dashboard's navigation entries have. */}
                  {(() => {
                    const TypeIcon = TOKEN_TYPE_ICONS[type];
                    return <TypeIcon aria-hidden="true" strokeWidth={1.5} />;
                  })()}
                  <span className="truncate">{tokenTypeLabel(type)}</span>
                  {collapsed ? (
                    <ChevronRight
                      aria-hidden="true"
                      size={14}
                      className="shrink-0 text-foreground-subtle"
                    />
                  ) : (
                    <ChevronDown
                      aria-hidden="true"
                      size={14}
                      className="shrink-0 text-foreground-subtle"
                    />
                  )}
                </button>
                {/* Revealed by the row, not standing in it: seventeen always-on
                 *  pluses read as a column of noise beside the names. Focus
                 *  reveals it too, or it would be unreachable by keyboard. */}
                <SectionAddButton
                  label={`Add ${tokenTypeLabel(type)} token`}
                  className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={(e) =>
                    onCreateToken?.(type, anchorBesideTrigger(e.currentTarget))
                  }
                />
              </div>
              {!collapsed && <div className="pb-1">{rows}</div>}
            </div>
          );
        }

        // Badge variant — the manager / picker header (count + hover `+`).
        return (
          <div key={type}>
            <TokenGroupHeader
              label={tokenTypeLabel(type)}
              count={leafCount}
              collapsed={collapsed}
              onToggle={(e) => toggleType(type, e.altKey)}
              onAdd={(e) =>
                onCreateToken?.(type, anchorBesideTrigger(e.currentTarget))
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
  /**
   * The group's concrete registry type. It namespaces folder-collapse state,
   * and it is the type a Token created from a folder's `+` is created AS — so
   * it has to be the real thing, not a key that happens to read like one.
   */
  type: TokenType;
  nodes: TokensTreeNode[];
  /**
   * The full `setId`-scoped tokens map. Used to validate folder rename
   * commits against collisions — paths outside the renamed group that would
   * collide with the new prefix abort the commit with an inline error.
   */
  allPaths: ReadonlyMap<TokenId, Token>;
  collapsedFolders: Set<string>;
  /** Token paths bound on the current selection — chips in this set go dark. */
  appliedPaths: ReadonlySet<string>;
  onToggleFolder: (key: string) => void;
  onEditToken?: (
    setId: string,
    tokenId: TokenId,
    path: string,
    anchor?: TriggerAnchor,
  ) => void;
  onDeleteToken?: (path: string) => void;
  /** Copy one Token beside itself, through the canonical duplicate command. */
  onDuplicateToken?: (path: string) => void;
  onCreateToken?: (
    type: TokenType,
    anchor?: TriggerAnchor,
    prefix?: string,
  ) => void;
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
  appliedPaths,
  onToggleFolder,
  onEditToken,
  onDeleteToken,
  onDuplicateToken,
  onCreateToken,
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
      {groupTokensTreeIntoBands(visible).map((band) => {
        if (band.kind === 'folder') {
          const node = band.node;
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
              const wouldCollide = [...allPaths.values()].some((token) => {
                const p = token.path ?? token.name;
                const inOldGroup = p === oldPath || p.startsWith(oldPath + '.');
                if (inOldGroup) return false;
                return p === trimmed || p.startsWith(trimmed + '.');
              });
              if (wouldCollide) {
                return {
                  ok: false,
                  error: `Tokens already exist under "${trimmed}"`,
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
              <div className="group relative">
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => onToggleFolder(key)}
                // A folder's name sits where its type's name does, then one
                // step per level below that.
                style={{ paddingLeft: TEXT_ORIGIN + INDENT_STEP * node.level }}
                className={menuItemClassName(
                  'interactive',
                  'cursor-pointer text-left',
                )}
              >
                <span className="truncate">{node.label}</span>
                {/* After the label, like every other disclosure in the shell —
                 *  a chevron in front would put the folder's name in a
                 *  different column from the Tokens sitting under it. */}
                <Chevron
                  aria-hidden="true"
                  size={14}
                  className="shrink-0 text-foreground-subtle"
                />
              </button>
              {/* Creates INTO this folder: the form opens with an empty name,
               *  because the group is what pressing this said. */}
              <SectionAddButton
                label={`Add token in ${node.label}`}
                className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                onClick={(e) =>
                  onCreateToken?.(
                    type,
                    anchorBesideTrigger(e.currentTarget),
                    node.path,
                  )
                }
              />
              </div>
            </RenameDuplicateDeleteMenu>
          );
        }

        return (
          // A run of Tokens under the same folder, laid out BESIDE each other
          // and wrapping. A Set holds far more Tokens than a screen holds rows,
          // so one per line spends the panel's width on nothing and buries the
          // rest below the fold.
          <div
            key={`leaves:${band.nodes[0]!.path}`}
            className="flex flex-wrap gap-1.5 py-0.5 pr-3"
            // Tokens take no step of their own — they line up with whatever
            // names them: the folder holding them, or the type row itself when
            // nothing does. That grouping is already said above them, and
            // saying it twice only walks the list toward the right edge.
            style={{
              paddingLeft:
                TEXT_ORIGIN + INDENT_STEP * Math.max(0, band.level - 1),
            }}
          >
            {band.nodes.map((node) => (
              <TokenRow
                key={node.path}
                path={node.path}
                token={node.token}
                variant="chip"
                applied={appliedPaths.has(node.path)}
                onEdit={(e) =>
                  onEditToken?.(
                    setId,
                    node.tokenId,
                    node.path,
                    e ? anchorBesideTrigger(e.currentTarget) : undefined,
                  )
                }
                withContextMenu
                onDelete={onDeleteToken}
                onDuplicate={onDuplicateToken}
                moveToSet={moveToSet}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
