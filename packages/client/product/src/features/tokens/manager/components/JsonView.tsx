import { useMemo } from 'react';
import { Copy } from '@repo/ui-kit/icons';
import {
  TokenPathProjectionConflictError,
  tokensToDtcgJson,
  type Token,
} from '@repo/engine/tokens';
import { useTokenSet } from '@/features/editor/core/tokens';

interface JsonViewProps {
  setId: string | null;
}

/**
 * Either the rendered DTCG document, or the reason this Set has no DTCG
 * document to render. The projection is total over Sets the store accepts, but
 * NOT over the DTCG tree: dotted paths are how the product groups Tokens, and
 * nothing stops a Set from holding `color.brand` beside `color.brand.hover`,
 * which DTCG cannot express because `brand` would be a token and a group at
 * once. That is a real authoring state, so the tab reports it rather than
 * rendering a partial tree the user might copy out as a complete export.
 */
type JsonProjection =
  | { readonly kind: 'json'; readonly text: string }
  | {
      readonly kind: 'conflict';
      readonly path: string;
      readonly conflictingPath: string;
    };

export function JsonView({ setId }: JsonViewProps) {
  const set = useTokenSet(setId ?? '');

  const projection = useMemo<JsonProjection>(() => {
    if (!set) return { kind: 'json', text: '' };
    // The Set stores Tokens by id; DTCG nests them by PATH. Re-keying is where
    // a same-path pair would collapse, so it reports rather than dropping one
    // silently — the store refuses such a pair on write, but it models a name
    // conflict as a live lookup result, so a merge can still produce one.
    const byPath: Record<string, Token> = Object.create(null);
    for (const token of set.tokens.values()) {
      if (Object.prototype.hasOwnProperty.call(byPath, token.path)) {
        return { kind: 'conflict', path: token.path, conflictingPath: token.path };
      }
      byPath[token.path] = token;
    }
    try {
      return { kind: 'json', text: JSON.stringify(tokensToDtcgJson(byPath), null, 2) };
    } catch (error) {
      if (error instanceof TokenPathProjectionConflictError) {
        return {
          kind: 'conflict',
          path: error.path,
          conflictingPath: error.conflictingPath,
        };
      }
      throw error;
    }
  }, [set]);

  const json = projection.kind === 'json' ? projection.text : '';

  if (!setId || !set) {
    return (
      <div className="flex-1 flex items-center justify-center text-label text-[var(--foreground-muted)]">
        Select a set to view JSON
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--panel-separator)]">
        <span className="text-label text-[var(--foreground-muted)]">{set.name} — DTCG JSON</span>
        {projection.kind === 'json' && (
          <button
            type="button"
            className="p-1 text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
            title="Copy to clipboard"
            onClick={() => navigator.clipboard.writeText(json)}
          >
            <Copy size={12} />
          </button>
        )}
      </div>
      {projection.kind === 'conflict' ? (
        <div className="flex-1 overflow-auto p-3 text-caption text-[var(--foreground-muted)] leading-relaxed">
          <p className="text-[var(--foreground)]">
            This set cannot be shown as DTCG JSON.
          </p>
          <p className="mt-1">
            <span className="font-mono">{projection.conflictingPath}</span>{' '}
            conflicts with{' '}
            <span className="font-mono">{projection.path}</span>. Rename one of
            them to see the JSON.
          </p>
        </div>
      ) : (
        <pre className="flex-1 overflow-auto p-3 text-caption font-mono text-[var(--foreground)] leading-relaxed whitespace-pre select-all">
          {json}
        </pre>
      )}
    </div>
  );
}
