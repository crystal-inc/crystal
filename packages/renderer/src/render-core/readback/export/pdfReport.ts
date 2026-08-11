/**
 * The vector-PDF emitter's degradation report, decoded into the product's
 * `ExportReport`.
 *
 * render-core records every lossy-but-representable conversion as it emits, and
 * publishes the list as JSON beside the PDF bytes. Both hosts hand it back with
 * the export it describes; this is the one place it becomes the shape the rest
 * of the app already speaks, so a PDF loss reaches the user through the same
 * path an SVG loss does.
 *
 * A report that stops here would make the never-silent contract a claim rather
 * than a fact: the emitter would note a dropped frost and the user would find
 * out by looking at the file.
 */

import {
  approximatedOutcome,
  createExportReportBuilder,
  degradation,
  omittedOutcome,
  rasterizedOutcome,
  EXPORT_DEGRADATION_CODES,
  type ExportDegradationCode,
  type ExportReport,
} from '@repo/engine/export';

/** One entry as render-core writes it. */
interface WireDegradation {
  readonly code: string;
  readonly status: string;
  readonly node: number;
}

const KNOWN_CODES: ReadonlySet<string> = new Set(EXPORT_DEGRADATION_CODES);

const EMPTY: ExportReport = createExportReportBuilder().build();

function isWireDegradation(value: unknown): value is WireDegradation {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Partial<WireDegradation>;
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.status === 'string' &&
    typeof candidate.node === 'number'
  );
}

/**
 * Decode render-core's JSON report. Malformed input yields an EMPTY report
 * rather than throwing: a decoder that can fail the export would make a
 * reporting change able to break the thing it reports on.
 *
 * A code this build does not know is reported as `unsupported-node` carrying the
 * raw code, so a renderer ahead of the app still surfaces the loss instead of
 * swallowing it.
 */
export function decodePdfExportReport(json: string): ExportReport {
  if (json.length === 0) return EMPTY;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return EMPTY;
  }
  if (!Array.isArray(parsed)) return EMPTY;

  const builder = createExportReportBuilder();
  for (const entry of parsed) {
    if (!isWireDegradation(entry)) continue;
    const nodeId = String(entry.node);
    const reason = KNOWN_CODES.has(entry.code)
      ? degradation(entry.code as ExportDegradationCode)
      : degradation('unsupported-node', entry.code);
    switch (entry.status) {
      case 'rasterized':
        builder.add(rasterizedOutcome(nodeId, reason));
        break;
      case 'approximated':
        builder.add(approximatedOutcome(nodeId, reason));
        break;
      case 'omitted':
        builder.add(omittedOutcome(nodeId, reason));
        break;
      default:
        // An unknown STATUS is still a loss the emitter chose to record, and
        // omitted is the reading that never overstates what survived.
        builder.add(omittedOutcome(nodeId, reason));
        break;
    }
  }
  return builder.build();
}
