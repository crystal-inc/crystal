export function DropOverlay() {
  return (
    <div
      className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center"
      style={{ background: 'color-mix(in srgb, var(--primary) 8%, transparent)', border: '2px dashed var(--primary)' }}
    >
      <div
        className="flex flex-col items-center gap-2 px-6 py-4 rounded-xl"
        style={{ background: 'color-mix(in srgb, var(--panel-bg) 90%, transparent)', backdropFilter: 'blur(8px)' }}
      >
        <span className="text-sm font-medium text-foreground">Drop image</span>
      </div>
    </div>
  );
}
