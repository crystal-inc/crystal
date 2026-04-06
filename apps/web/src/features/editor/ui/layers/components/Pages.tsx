import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';

export function LayersPages() {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const activePageId = useWorkspaceStore((s) => s.activePageId);
  const pages = useWorkspaceStore((s) => s.pages);
  const switchPage = useWorkspaceStore((s) => s.switchPage);
  const addPage = useWorkspaceStore((s) => s.addPage);

  if (!workspace) return null;

  return (
    <div className="flex flex-col gap-0.5 px-3 my-2">
      {workspace.pageIds.map((pageId) => {
        const page = pages.get(pageId);
        if (!page) return null;
        const isActive = pageId === activePageId;

        return (
          <button
            key={pageId}
            type="button"
            onClick={() => switchPage(pageId)}
            className={`flex items-center justify-between w-full text-left py-1.5 px-2 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
              isActive
                ? 'bg-primary/8 text-primary'
                : 'text-foreground-muted hover:bg-surface-hover hover:text-foreground'
            }`}
          >
            <span>{page.name}</span>
            {isActive && <span className="w-1.5 h-1.5 rounded-full bg-primary" />}
          </button>
        );
      })}

      <button
        type="button"
        onClick={() => addPage(`Page ${workspace.pageIds.length + 1}`)}
        className="text-left py-1.5 px-2 rounded-lg text-[11px] text-foreground-muted hover:bg-surface-hover hover:text-foreground cursor-pointer transition-colors"
      >
        + Add page
      </button>
    </div>
  );
}
