import type {
  PluginInstallProvenance,
  PluginTrust,
} from './PluginArtifactStore';

export const INSTALL_SOURCE_TRUST = Object.freeze({
  'local-file': Object.freeze({ status: 'Unverified' as const }),
  'https-download': Object.freeze({ status: 'Unverified' as const }),
});

// TODO: Add a signed marketplace source after its trust-root and key-rotation design is approved.

export function trustForInstallSource(
  source: PluginInstallProvenance,
): PluginTrust {
  return INSTALL_SOURCE_TRUST[source.kind];
}
