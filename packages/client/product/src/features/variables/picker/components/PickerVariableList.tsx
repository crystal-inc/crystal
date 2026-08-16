import type { TokenType } from '@repo/engine/variables';
import type { FilteredTokenGroup } from '../../shared/types';
import { TokenRow } from '../../shared/components/VariableRow';

interface PickerTokenListProps {
  groups: FilteredTokenGroup[];
  onSelect: (token: { name: string; type: TokenType }) => void;
}

export function PickerTokenList({ groups, onSelect }: PickerTokenListProps) {
  if (groups.length === 0) {
    return (
      <div className="px-3 py-4 text-center text-label text-[var(--foreground-muted)]">
        No matching tokens
      </div>
    );
  }

  return (
    <div className="overflow-y-auto max-h-[200px]">
      {groups.map((group) => (
        <div key={group.setId}>
          <div className="px-3 py-1 text-caption font-medium text-[var(--foreground-muted)]">
            {group.setName}
          </div>
          {group.tokens.map(({ path, token }) => (
            <TokenRow
              key={path}
              path={path}
              token={token}
              variant="row"
              onClick={() => onSelect({ name: path, type: token.type })}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
