import type { HostId } from './host';

/** The capability is never available on this host (Capacitor `Unimplemented`). */
export class Unimplemented extends Error {
  constructor(readonly capability: string, readonly host: HostId) {
    super(`Capability "${capability}" is not implemented on host "${host}"`);
    this.name = 'Unimplemented';
  }
}

/** The capability could exist but a prerequisite is missing (Capacitor `Unavailable`). */
export class Unavailable extends Error {
  constructor(readonly capability: string, readonly host: HostId, readonly reason: string) {
    super(`Capability "${capability}" is unavailable on host "${host}": ${reason}`);
    this.name = 'Unavailable';
  }
}
