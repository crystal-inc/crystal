import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import type { MaterializedToken, Token, TokenId } from '@repo/engine/tokens';
import { menuItemClassName } from '@/shared/app-shell';
import {
  groupTokensByRegistryType,
  tokenTypeLabel,
} from '../../shared/domain/tokenTypeGroups';
import { TOKEN_TYPE_ICONS } from '../../shared/domain/tokenTypeIcons';
import { TokenRow } from '../../shared/components/TokenRow';
import {
  buildTokensTree,
  groupTokensTreeIntoBands,
} from '../../shared/components/tokensTree';
import {
  folderIndent,
  tokenBandIndent,
} from '../../shared/components/tokenRowIndent';
import { useAppliedTokenPaths } from '../../shared/hooks';

interface CanvasTokenListProps {
  tokens: readonly MaterializedToken[];
  /**
   * Whether a layer may take these Tokens. Required, with no default: this
   * surface exists to apply, so "may these be applied" is not a question it may
   * answer by omission. `false` renders every chip inert (see `TokenRow`).
   */
  applicable: boolean;
  /**
   * What to say when `tokens` is empty. The surface's to write, because only it
   * knows WHY it handed over nothing, and one sentence covering every reason is
   * the sentence that misleads on most of them.
   *
   * `null` says the caller knows there is something to show — the list then has
   * nothing to explain and says nothing.
   */
  emptyLine: string | null;
}

/**
 * The Tokens a designer can apply, read-only, for the canvas-side panel.
 *
 * Deliberately NOT `TokenList` with its authoring switched off. That component
 * exists to AUTHOR — create, rename, duplicate, move, delete, and hold the
 * per-Set targeting all of it needs — and every one of those is a prop this
 * surface would pass as undefined. What the two genuinely share is how a Token
 * list LOOKS, and that is shared: the tree, the banding, the chip, the type
 * glyphs and the indent rules are all imported here rather than restated.
 *
 * Empty types are omitted, unlike in the panel. There the catalog is the point
 * — it is where a designer discovers what can be made — but nothing can be made
 * here, so a type with no Tokens is a row that answers nothing.
 */
export function CanvasTokenList({
  tokens,
  applicable,
  emptyLine,
}: CanvasTokenListProps) {
  const appliedPaths = useAppliedTokenPaths();
  const [collapsedTypes, setCollapsedTypes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const groups = useMemo(
    () =>
      groupTokensByRegistryType<MaterializedToken>(tokens).filter(
        (group) => group.tokens.length > 0,
      ),
    [tokens],
  );

  const toggle = (
    setCollapsed: (next: (current: ReadonlySet<string>) => Set<string>) => void,
    key: string,
  ) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  if (groups.length === 0) {
    if (emptyLine === null) return null;
    return (
      <p className='px-2 py-1 text-caption text-[var(--foreground-muted)]'>
        {emptyLine}
      </p>
    );
  }

  return (
    <div className='flex flex-col'>
      {groups.map((group) => {
        const TypeIcon = TOKEN_TYPE_ICONS[group.type];
        const typeCollapsed = collapsedTypes.has(group.type);
        const tree = buildTokensTree(
          group.tokens.map((token): [TokenId, string, Token] => [
            token.id,
            token.path,
            token,
          ]),
        );

        return (
          <div key={group.type}>
            <button
              type='button'
              aria-expanded={!typeCollapsed}
              onClick={() => toggle(setCollapsedTypes, group.type)}
              // `content`, not the panel's `chrome`: this list stands among
              // the layer and task rows, and matching them is the whole point
              // of sitting here rather than in the panel.
              className={menuItemClassName(
                'interactive',
                'w-full cursor-pointer',
                { emphasis: 'content' },
              )}
            >
              <TypeIcon aria-hidden='true' strokeWidth={1.5} />
              <span className='truncate'>{tokenTypeLabel(group.type)}</span>
              {typeCollapsed ? (
                <ChevronRight
                  aria-hidden='true'
                  size={12}
                  className='shrink-0 text-foreground-subtle'
                />
              ) : (
                <ChevronDown
                  aria-hidden='true'
                  size={12}
                  className='shrink-0 text-foreground-subtle'
                />
              )}
            </button>

            {typeCollapsed
              ? null
              : groupTokensTreeIntoBands(tree).map((band) => {
                  if (band.kind === 'folder') {
                    const key = `${group.type}::${band.node.path}`;
                    const folderCollapsed = collapsedFolders.has(key);
                    const Chevron = folderCollapsed
                      ? ChevronRight
                      : ChevronDown;
                    return (
                      <button
                        key={key}
                        type='button'
                        aria-expanded={!folderCollapsed}
                        onClick={() => toggle(setCollapsedFolders, key)}
                        style={{
                          paddingLeft: folderIndent(band.node.level, 'content'),
                        }}
                        className={menuItemClassName(
                          'interactive',
                          'cursor-pointer text-left',
                          { emphasis: 'content' },
                        )}
                      >
                        <span className='truncate'>{band.node.label}</span>
                        <Chevron
                          aria-hidden='true'
                          size={12}
                          className='shrink-0 text-foreground-subtle'
                        />
                      </button>
                    );
                  }

                  const hidden = band.nodes.filter((node) =>
                    isUnderCollapsedFolder(
                      node.path,
                      group.type,
                      collapsedFolders,
                    ),
                  );
                  if (hidden.length === band.nodes.length) return null;

                  return (
                    <div
                      key={`leaves:${band.nodes[0]!.path}`}
                      className='flex flex-wrap gap-1.5 py-0.5 pr-3'
                      style={{
                        paddingLeft: tokenBandIndent(band.level, 'content'),
                      }}
                    >
                      {band.nodes.map((node) => (
                        <TokenRow
                          key={node.path}
                          path={node.path}
                          token={node.token}
                          variant='chip'
                          applicable={applicable}
                          applied={appliedPaths.has(node.path)}
                        />
                      ))}
                    </div>
                  );
                })}
          </div>
        );
      })}
    </div>
  );
}

/** True when any ancestor folder of `path` is collapsed within `type`. */
function isUnderCollapsedFolder(
  path: string,
  type: string,
  collapsed: ReadonlySet<string>,
): boolean {
  const segments = path.split('.');
  for (let depth = 1; depth < segments.length; depth += 1) {
    if (collapsed.has(`${type}::${segments.slice(0, depth).join('.')}`)) {
      return true;
    }
  }
  return false;
}
