import type { HostId } from './host';

/** The capability is never available on this host (Capacitor `Unimplemented`). */
export class Unimplemented extends Error {
  // Explicit fields (not parameter properties) so this file stays erasable-syntax
  // clean — apps that consume the SDK as SOURCE compile it under `erasableSyntaxOnly`.
  readonly capability: string;
  readonly host: HostId;
  constructor(capability: string, host: HostId) {
    super(`Capability "${capability}" is not implemented on host "${host}"`);
    this.capability = capability;
    this.host = host;
    this.name = 'Unimplemented';
  }
}

/** The capability could exist but a prerequisite is missing (Capacitor `Unavailable`). */
export class Unavailable extends Error {
  readonly capability: string;
  readonly host: HostId;
  readonly reason: string;
  constructor(capability: string, host: HostId, reason: string) {
    super(
      `Capability "${capability}" is unavailable on host "${host}": ${reason}`,
    );
    this.capability = capability;
    this.host = host;
    this.reason = reason;
    this.name = 'Unavailable';
  }
}
