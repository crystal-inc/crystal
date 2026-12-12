import { orderedAccessModes } from '@repo/api-contracts';
import { Hand, PageEdit, ShieldAlert, ShieldCheck } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  AGENT_ACCESS_MODE_LABELS,
  agentAccessModeTooltip,
} from '@/features/ai-agent/domain/aiNotices';
import { useAgentChatContext } from './AgentChatContext';

const accessModeIcons = {
  ask: Hand,
  'accept-edits': PageEdit,
  'approve-for-me': ShieldCheck,
  'full-access': ShieldAlert,
};

export function AgentChatAccessMode() {
  const { state, actions } = useAgentChatContext();
  const { accessMode, accessModes } = state;
  if (accessMode === null) return null;

  const options = orderedAccessModes(accessModes).map((mode) => {
    const Icon = accessModeIcons[mode];
    return {
      value: mode,
      label: AGENT_ACCESS_MODE_LABELS[mode],
      icon: <Icon size={14} strokeWidth={1.6} />,
      accent: mode === 'full-access' ? 'var(--agent-full-access)' : undefined,
    };
  });

  return (
    <Select
      trigger='icon'
      appearance='plain'
      menuSurface='floating'
      menuMinWidth={280}
      tooltip={agentAccessModeTooltip(accessMode)}
      options={options}
      value={accessMode}
      onChange={(value) => {
        const selected = options.find((option) => option.value === value);
        if (selected) actions.setAccessMode(selected.value);
      }}
    />
  );
}
