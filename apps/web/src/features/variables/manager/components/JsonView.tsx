import { useMemo } from 'react';
import { Copy } from 'lucide-react';
import { unflattenToJSON } from '@repo/engine/variables';
import { useVariableSet } from '@/features/variables/shared/hooks';

interface JsonViewProps {
  setId: string | null;
}

export function JsonView({ setId }: JsonViewProps) {
  const set = useVariableSet(setId ?? '');

  const json = useMemo(() => {
    if (!set) return '';
    return JSON.stringify(unflattenToJSON(set.variables), null, 2);
  }, [set]);

  if (!setId || !set) {
    return (
      <div className="flex-1 flex items-center justify-center text-[11px] text-[var(--foreground-muted)]">
        Select a set to view JSON
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--panel-separator)]">
        <span className="text-[11px] text-[var(--foreground-muted)]">{set.name} — DTCG JSON</span>
        <button
          type="button"
          className="p-1 text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
          title="Copy to clipboard"
          onClick={() => navigator.clipboard.writeText(json)}
        >
          <Copy size={12} />
        </button>
      </div>
      <pre className="flex-1 overflow-auto p-3 text-[10px] font-mono text-[var(--foreground)] leading-relaxed whitespace-pre select-all">
        {json}
      </pre>
    </div>
  );
}
