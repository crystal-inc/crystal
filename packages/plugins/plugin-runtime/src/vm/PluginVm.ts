import type { InstalledPluginArtifact } from '../install/PluginArtifactStore';

export interface PluginVmStart {
  readonly artifact: InstalledPluginArtifact;
  readonly sessionId: string;
  readonly signal: AbortSignal;
  readonly receive: (message: Uint8Array) => Promise<void>;
}

export type PluginVmStopReason = 'host-request' | 'session-closed' | 'shutdown';

export type PluginVmExit =
  | { readonly kind: 'stopped'; readonly reason: PluginVmStopReason }
  | {
      readonly kind: 'crashed';
      readonly error: {
        readonly kind: 'RuntimeFailure';
        readonly message?: string;
      };
    };

export interface PluginVmSession {
  readonly sessionId: string;
  readonly closed: Promise<PluginVmExit>;
  post(message: Uint8Array): Promise<void>;
  stop(reason: PluginVmStopReason): Promise<void>;
}

export interface PluginVm {
  start(input: PluginVmStart): Promise<PluginVmSession>;
}
