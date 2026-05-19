export function MultiSelectionInfo({ count }: { count: number }) {
  return (
    <div className="px-4 py-3">
      <span className="text-[11px] text-foreground-muted">
        {count} elements selected
      </span>
    </div>
  );
}
