import { useVariableSets } from '@/features/variables/shared/hooks';
import { VariableRow } from '../../shared/components/VariableRow';
import type { Variable, VariableSet } from '@repo/engine/variables';

interface SearchResultsProps {
  query: string;
  onSelectResult: (setId: string, path: string) => void;
}

export function SearchResults({ query, onSelectResult }: SearchResultsProps) {
  const sets = useVariableSets();
  const lowerQuery = query.toLowerCase();

  const groups: { set: VariableSet; matches: [string, Variable][] }[] = [];

  for (const [, set] of sets) {
    const matches = Object.entries(set.variables).filter(([path]) =>
      path.toLowerCase().includes(lowerQuery),
    );
    if (matches.length > 0) {
      groups.push({ set, matches });
    }
  }

  if (groups.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[11px] text-[var(--foreground-muted)]">
        No variables matching "{query}"
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-2">
      {groups.map(({ set, matches }) => (
        <div key={set.id}>
          <div className="text-[10px] text-[var(--foreground-muted)] px-2 py-1 font-medium">
            {set.name}
          </div>
          {matches.map(([path, variable]) => (
            <VariableRow
              key={path}
              path={path}
              variable={variable}
              onClick={() => onSelectResult(set.id, path)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
