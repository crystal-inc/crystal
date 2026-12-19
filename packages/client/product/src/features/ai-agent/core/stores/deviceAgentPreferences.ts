import {
  AgentIdSchema,
  type AgentId,
  type AgentModelSummary,
} from '@repo/api-contracts';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { deviceAgentOf } from '../../domain/deviceOfferingId';

interface DeviceAgentPreferences {
  disabledAgents: readonly AgentId[];
  setDisabled(agent: AgentId, disabled: boolean): void;
}

export const useDeviceAgentPreferences = create<DeviceAgentPreferences>()(
  persist(
    (set) => ({
      disabledAgents: [],
      setDisabled: (agent, disabled) =>
        set(({ disabledAgents }) => ({
          disabledAgents: disabled
            ? [...new Set([...disabledAgents, agent])]
            : disabledAgents.filter((id) => id !== agent),
        })),
    }),
    {
      name: 'crystal-device-agent-preferences',
      partialize: ({ disabledAgents }) => ({ disabledAgents }),
      merge: (saved, state) => {
        if (!saved || typeof saved !== 'object' || !('disabledAgents' in saved))
          return state;
        const ids = AgentIdSchema.array().safeParse(saved.disabledAgents);
        return ids.success ? { ...state, disabledAgents: ids.data } : state;
      },
    },
  ),
);

export function isDisabledDeviceModel(
  model: Pick<AgentModelSummary, 'id' | 'deviceModel' | 'executionLocation'>,
  disabledAgents: readonly AgentId[],
): boolean {
  const agent = deviceAgentOf(model);
  return agent !== null && disabledAgents.includes(agent);
}

export function assertDeviceModelEnabled(
  model: Parameters<typeof isDisabledDeviceModel>[0] | undefined,
): void {
  if (
    model &&
    isDisabledDeviceModel(
      model,
      useDeviceAgentPreferences.getState().disabledAgents,
    )
  )
    throw new Error('DEVICE_AGENT_DISABLED');
}
