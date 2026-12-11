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
