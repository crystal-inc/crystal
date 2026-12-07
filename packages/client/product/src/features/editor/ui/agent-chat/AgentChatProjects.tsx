import { ContextMenu } from '@repo/ui-kit/overlays';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { ChevronDown, Folder, X } from '@repo/ui-kit/icons';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/mutations/useWorkspaceProjects';

export function AgentChatProjects({
  projects,
  pending,
  error,
  onConnect,
  onDetach,
}: Readonly<{
  projects: readonly WorkspaceProject[];
  pending: boolean;
  error: string | null;
  onConnect(): void;
  onDetach(projectId: string): void;
}>) {
  return (
    <>
      {projects.length ? (
        <div className='flex min-w-0 shrink-0 items-center px-2 pb-2 text-label text-app-label-muted'>
          <ContextMenu appearance='inverted'>
            <ContextMenu.ButtonTrigger
              label='Connected projects'
              disabled={pending}
              className='flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-app-control-hover'
            >
              <Folder size={13} className='shrink-0' aria-hidden='true' />
              <OverflowFadeText>
                {projects.map((project) => project.name).join(', ')}
              </OverflowFadeText>
              <ChevronDown size={11} className='shrink-0' aria-hidden='true' />
            </ContextMenu.ButtonTrigger>
            <ContextMenu.Content>
              {projects.map((project) => (
                <ContextMenu.Item
                  key={project.id}
                  icon={<X size={14} />}
                  onSelect={() => onDetach(project.id)}
                >
                  Remove project
                </ContextMenu.Item>
              ))}
              <ContextMenu.Separator />
              <ContextMenu.Item
                icon={<Folder size={14} />}
                onSelect={onConnect}
              >
                Change project
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu>
        </div>
      ) : null}
      {error ? (
        <div role='alert' className='px-3 pb-2 text-label text-app-label-muted'>
          <TextWithLinks text={error} external />
        </div>
      ) : null}
    </>
  );
}
