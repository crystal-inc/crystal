import { Panel } from '@/shared/panel';

export function AiHistoryPanel() {
  return (
    <Panel.Body role='region' aria-label='AI history content'>
      <nav aria-label='AI history navigation'>
        <p className='px-2 py-3 text-label text-foreground-muted'>
          Open a workspace to view its AI activity.
        </p>
      </nav>
    </Panel.Body>
  );
}
