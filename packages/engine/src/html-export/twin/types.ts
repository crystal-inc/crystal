import type { ExportError } from '../../export';
import type { ResponsiveDocument } from '../responsiveModel';
import type { HtmlExportWarning } from '../types';

/** A param value as an entry's script reads it from `crystal.params`. */
export type TwinBehaviorParamValue = number | string | boolean;

/** One behavior entry as the runtime executes it. */
export interface TwinBehaviorEntry {
  readonly entryId: string;
  readonly nodeId: string;
  readonly js: string;
  readonly enabled: boolean;
  /** The entry's typed param values by key; absent when it has none. */
  readonly params?: Readonly<Record<string, TwinBehaviorParamValue>>;
  /** Declared structural targets, exposed to the bound entry as `crystal.refs`. */
  readonly nodeRefs?: Readonly<Record<string, string>>;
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
