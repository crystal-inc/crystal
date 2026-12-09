import type { Capabilities, Capability } from '../../capabilities';
import { supportFor } from '../../capabilities/descriptor';

/** Crystal capability profile derived from the canonical cross-host descriptor. */
export function createCrystalCapabilities(): Capabilities {
  const support = (capability: Capability) =>
    supportFor(String(capability), 'crystal');
  return {
    host: 'crystal',
    has: (capability) => {
      const value = support(capability);
      return value !== undefined && value !== 'unavailable';
    },
    fidelity: (capability) => {
      const value = support(capability);
      if (value === undefined || value === 'unavailable') return 'none';
      return value === 'map' ? 'native' : 'emulated';
    },
  };
}
