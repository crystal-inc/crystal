export function VariableList({ setId }: { setId: string }) {
  return (
    <div className="p-3 text-[11px] text-[var(--foreground-muted)]">
      Variables for set: {setId}
    </div>
  );
}
