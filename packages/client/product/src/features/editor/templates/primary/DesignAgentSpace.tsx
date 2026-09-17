import { useDesignRunWorkspacePanel } from '@/features/design-agent/DesignRunWorkspaceProvider';
import { DesignRunPanel } from '@/features/design-agent/ui/DesignRunPanel';

export function DesignAgentSpace() {
  const panel = useDesignRunWorkspacePanel();

  return (
    <div className='h-full min-h-0 overflow-hidden bg-app-surface'>
      {panel === null ? (
        <p role='alert' className='p-3 text-label text-foreground-secondary'>
          AI is unavailable in this app. Open this document in an app with a
          connected design agent.
        </p>
      ) : (
        <DesignRunPanel {...panel} />
      )}
    </div>
  );
}
