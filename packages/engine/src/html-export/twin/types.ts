import type { ExportError } from '../../export';
import type { ResponsiveDocument } from '../responsiveModel';
import type { HtmlExportWarning } from '../types';

/** One behavior entry as the runtime executes it. */
export interface TwinBehaviorEntry {
  readonly entryId: string;
  readonly nodeId: string;
  readonly js: string;
  readonly enabled: boolean;
}

/** Everything the live twin swaps in on an update. */
export interface TwinPatch {
  readonly bodyHtml: string;
  readonly lookCss: string;
  readonly behaviorCss: string;
  readonly model: ResponsiveDocument | null;
  readonly entries: readonly TwinBehaviorEntry[];
}

export type TwinSerializationResult =
  | {
      ok: true;
      html: string;
      patch: TwinPatch;
      warnings: readonly HtmlExportWarning[];
    }
  | {
      ok: false;
      html: '';
      error: ExportError;
      warnings: readonly HtmlExportWarning[];
    };
