import type { HostId } from './host';

/** Opaque, append-only capability key (Wayland-style: never remove/repurpose). */
export type Capability = string & { readonly __cap: unique symbol };

export const cap = (key: string): Capability => key as Capability;

export interface Capabilities {
  readonly host: HostId;
  has(c: Capability): boolean;
  fidelity(c: Capability): 'native' | 'emulated' | 'none';
}
