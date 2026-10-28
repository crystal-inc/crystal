import type { LocalAiHost } from '@/platform';
export type AgentFileReference = Readonly<{ path: string; deviceId?: string }>;

/** Markdown encodes destinations; a literal filename always wins over its decoded spelling. */
export async function resolveLocalAgentFile(
  host: Pick<LocalAiHost, 'localFile' | 'deviceId'> | undefined,
  workspaceId: string,
  reference: AgentFileReference,
  action: 'resolve' | 'open' = 'resolve',
) {
  if (!host?.localFile) return null;
  if (reference.deviceId && reference.deviceId !== (await host.deviceId()))
    return null;
  const paths = [reference.path];
  try {
    const decoded = decodeURIComponent(reference.path);
    if (decoded !== reference.path) paths.push(decoded);
  } catch {
    /* A literal percent is valid in a native filename. */
  }
  for (const path of paths) {
    const file = await host.localFile({ action, workspaceId, path });
    if (file && (!reference.deviceId || file.deviceId === reference.deviceId))
      return file;
  }
  return null;
}
