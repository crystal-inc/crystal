import {
  agentIdOfDeviceAdapter,
  type AgentModelSummary,
} from '@repo/api-contracts';

export type DeviceOfferingId = {
  adapterId: string;
  runtimeModelId: string;
};

/**
 * A device offering id is `device:<adapterId>:<runtimeModelId>`. A native
 * adapter id (`codex-cli`) has no colon; an ACP one is `acp:<registryId>` and
 * carries its own. The runtime model id may contain colons.
 */
const DEVICE_OFFERING = /^device:((?:acp:)?[^:]+):(.+)$/;

export function parseDeviceOfferingId(id: string): DeviceOfferingId | null {
  const match = DEVICE_OFFERING.exec(id);
  return match ? { adapterId: match[1]!, runtimeModelId: match[2]! } : null;
}

/** The device adapter of a model: its deviceModel's, else the one in its offering id. */
export function deviceAdapterOf(
  model: Pick<AgentModelSummary, 'id' | 'deviceModel'>,
): string | null {
  return (
    model.deviceModel?.adapterId ??
    parseDeviceOfferingId(model.id)?.adapterId ??
    null
  );
}

export function deviceAgentOf(
  model: Pick<AgentModelSummary, 'id' | 'deviceModel' | 'executionLocation'>,
) {
  if (model.executionLocation !== 'device') return null;
  const adapter = deviceAdapterOf(model);
  return adapter ? agentIdOfDeviceAdapter(adapter) : null;
}
