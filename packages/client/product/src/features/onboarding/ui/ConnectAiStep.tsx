import { IntegratedAgentList } from '@/features/settings/components/IntegratedAgentList';

export function ConnectAiProviders() {
  return (
    <div className='dashboard-surface w-full'>
      <IntegratedAgentList surface='onboarding' />
    </div>
  );
}
