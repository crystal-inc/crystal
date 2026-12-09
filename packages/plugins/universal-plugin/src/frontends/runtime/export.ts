import type {
  ExportNodeOptions,
  NeutralExportFormat,
  PluginExport,
} from '../session/types';
import type { HostId } from '../../host';
import type { ReadableNodeKind } from '../../ir/operation';
import { Unavailable } from '../../errors';
import { targetKindsFor } from '../../capabilities/descriptor';

/**
 * The EXPORT capability (layer D, neutral). Wraps a host-injected {@link ExportPort}
 * (the host implements it over X1 — the `@repo/engine/svg-export` serializer — for
 * `svg`, and render-core for `png`/`jpg`/`pdf`) into the
 * plugin-facing {@link PluginExport} the figma / penpot NODE façades reach through
 * `node.exportAsync` / `shape.export`.
 *
 * NEUTRAL by construction — no `@repo/*` import. The only work here is a
 * NEVER-SILENT empty guard: a port that resolves an empty string / zero-byte buffer
 * (an unknown/retired node id, an empty bake) REJECTS with a typed
 * {@link ExportEmptyError} rather than handing the caller a silent empty result.
 * Host-format quirks (figma `PNG`→`png`, penpot `jpeg`→`jpg`) are
 * resolved in the per-host settings mappers at the façade, not here.
 */

/** Thrown when the host export port resolves an empty payload (no bytes / empty string). Never-silent. */
export class ExportEmptyError extends Error {
  readonly nodeId: string;
  readonly format: NeutralExportFormat;
  constructor(nodeId: string, format: NeutralExportFormat) {
    super(`export of node "${nodeId}" as ${format} produced an empty result`);
    this.nodeId = nodeId;
    this.format = format;
    this.name = 'ExportEmptyError';
  }
}
/**
 * The host port the export capability drives. `svg` → a STRING (X1's serializer);
 * `png`/`jpg`/`pdf` → BYTES (render-core). The SDK never calls wasm directly —
 * the host injects this port exactly as the runtime-host spec routes `exportNode`.
 */
export interface ExportPort {
  exportNode(id: string, opts: ExportNodeOptions): Promise<Uint8Array | string>;
}

export function assertExportTargetSupported(
  kind: ReadableNodeKind | undefined,
  format: NeutralExportFormat,
  host: HostId,
): void {
  const targetKinds = targetKindsFor(`node.export.${format}`);
  if (targetKinds && (kind === undefined || !targetKinds.includes(kind))) {
    throw new Unavailable(
      `node.export.${format}`,
      host,
      `export is available only for ${targetKinds.join(', ')} targets`,
    );
  }
}

/** A payload is empty when it's a zero-length string or a zero-byte buffer. */
function isEmpty(result: Uint8Array | string): boolean {
  return typeof result === 'string'
    ? result.length === 0
    : result.byteLength === 0;
}

/** Build the neutral {@link PluginExport} over an {@link ExportPort}. */
export function createExport(port: ExportPort): PluginExport {
  return {
    async exportNode(id, opts) {
      const result = await port.exportNode(id, opts);
      if (isEmpty(result)) throw new ExportEmptyError(id, opts.format);
      return result;
    },
  };
}
