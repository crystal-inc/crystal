import { ContextMenu } from '@repo/ui-kit/overlays';
import { ChevronDown, Folder, Plus, X } from '@repo/ui-kit/icons';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { type WorkspaceProjectFolder } from '@/features/editor/core/code-projects/workspaceProjectSource';

export function AgentChatProjects({
  projects,
  importing,
  pending,
  error,
  onSelect,
  onRemove,
  onConnect,
}: Readonly<{
  projects: readonly WorkspaceProject[];
  importing: readonly WorkspaceProjectFolder[];
  pending: boolean;
  error: string | null;
  onSelect(projectId: string): void;
  onRemove(projectId: string): void;
  onConnect?(): void;
}>) {
  const mainProject = projects.find((project) => project.connected);
  const orderedProjects = mainProject
    ? [mainProject, ...projects.filter(({ id }) => id !== mainProject.id)]
    : projects;
  const names = [
    ...orderedProjects.map(({ name }) => name),
    ...importing.map(({ name }) => name),
  ];
  return (
    <>
      {names.length ? (
        <div className='flex min-w-0 shrink-0 items-center px-2 pb-2 text-label text-app-label-muted'>
          <ContextMenu appearance='inverted'>
            <ContextMenu.ButtonTrigger
              label={
                mainProject
                  ? `Main project: ${mainProject.name}`
                  : 'Choose project'
              }
              disabled={pending}
              className='flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-app-control-hover'
            >
              <Folder size={13} className='shrink-0' aria-hidden='true' />
              <OverflowFadeText>{names.join(', ')}</OverflowFadeText>
              <ChevronDown size={11} className='shrink-0' aria-hidden='true' />
            </ContextMenu.ButtonTrigger>
            <ContextMenu.Content className='max-w-[min(320px,calc(100vw-16px))]'>
              {orderedProjects.map((project) => (
                <div key={project.id} className='flex items-center gap-1'>
                  <ContextMenu.Item
                    className='min-w-0 flex-1'
                    icon={<Folder size={14} />}
                    fadeLabel
                    disabled={project.unavailable}
                    shortcut={
                      project.legacyConnection
                        ? 'Use for Project'
                        : project.connected
                          ? 'Main'
                          : undefined
                    }
                    onSelect={() => {
                      if (!project.connected || project.legacyConnection)
                        onSelect(project.id);
                    }}
                  >
                    {project.name}
                  </ContextMenu.Item>
                  <ContextMenu.Item
                    className='w-8 shrink-0 justify-center px-0'
                    icon={<X size={14} />}
                    onSelect={() => onRemove(project.id)}
                  >
                    <span className='sr-only'>
                      {`Remove project (${project.name})`}
                    </span>
                  </ContextMenu.Item>
                </div>
              ))}
              {importing.map(({ directory, name }) => (
                <ContextMenu.Item
                  key={directory}
                  icon={<Folder size={14} />}
                  fadeLabel
                  disabled
                  onSelect={() => {}}
                >
                  {name}
                </ContextMenu.Item>
              ))}
              {onConnect ? (
                <ContextMenu.Item
                  icon={<Plus size={14} />}
                  onSelect={onConnect}
                >
                  Add another project
                </ContextMenu.Item>
              ) : null}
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
