/**
 * An import of a foreign format (`.fig`, `.penpot`, HTML) or of a design read
 * through an account (Figma, Paper): its input is converted to the shared
 * source IR, then written into the new file's untouched pages
 * (`finalizeSourceImport`), keeping any page the user already worked on. A
 * new format is its conversion and its error class; `.crystal` needs no
 * conversion and writes its own patch (`importCrystalFile`).
 */
import type { ImportFailureCode } from '@repo/api-contracts';
import type { SourceImportIR } from '@repo/engine/import';
import {
  SourceImportValidationError,
  finalizeSourceImport,
} from '@repo/workspace/operations';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import type { NewFileImport } from './importIntoNewFile';

export interface ConvertedFileImport {
  readonly source: NewFileImport<SourceImportIR>['source'];
  readonly workspaceName: string;
  /** Refuses, before any file exists, what is known without reading the input. */
  admit?(): void;
  /** Reads and converts the input; each attempt reads it again. */
  convert(signal: AbortSignal): Promise<SourceImportIR>;
  /** The undo label of the written content. */
  readonly label: string;
  /** The importer's own error, which knows what it counts as in analytics. */
  isImportError(
    error: unknown,
  ): error is { readonly failure: ImportFailureCode };
  /** The importer's error for a design the workspace refuses. */
  invalidDesign(error: SourceImportValidationError): Error;
}

export function convertedFileImport(
  spec: ConvertedFileImport,
): NewFileImport<SourceImportIR> {
  return {
    source: spec.source,
    workspaceName: spec.workspaceName,
    admit: spec.admit,
    prepare: (signal) => spec.convert(signal),
    prepareFailure: (error) =>
      spec.isImportError(error) ? error.failure : 'conversion-failed',
    write: async (doc, ir, signal, { untouchedPages }) => {
      try {
        await finalizeSourceImport(doc, ir, {
          label: spec.label,
          // Pages the user touched are kept as they are; the rest are added.
          intoPages: untouchedPages,
          slices: abortableWriteSlices(signal),
        });
      } catch (error) {
        if (error instanceof SourceImportValidationError)
          throw spec.invalidDesign(error);
        throw error;
      }
      return ir.warnings;
    },
  };
}
