import { parseDeviceOfferingId } from '@/features/ai-agent/domain/deviceOfferingId';

/** Switching between two different device agents opens a new transcript for the existing chat. */
export function modelSwitchNeedsHandoff(from: string, to: string): boolean {
  const previous = parseDeviceOfferingId(from)?.adapterId;
  const next = parseDeviceOfferingId(to)?.adapterId;
  return previous !== undefined && next !== undefined && previous !== next;
}
