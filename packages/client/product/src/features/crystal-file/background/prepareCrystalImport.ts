/**
 * The background task that reads a `.crystal` file up to the patch a new
 * workspace takes: unpack the container, parse the design strictly, count
 * the geometry the engine will round, plan which images are absent, and diff
 * the design from an empty document. The patch's ops go back in parts and the
 * bundle's image and font bytes are moved, so the editor never holds the
 * parsed design; it rebases the patch onto the new workspace's pages
 * (`rebaseOntoFreshDocument`).
 *
 * A refused file is answered, not thrown: a thrown error crosses the worker
 * as its name and message only, and the caller needs its code and diagnostics.
 *
 * The worker imports this module: it must not import the runner.
 */
import {
  diff,
  emptyDocument,
  parse,
  planAssetRestore,
  unpack,
  type AssetRestorePlan,
  type CrystalBundle,
  type CrystalPatchOp,
  type ParseDiagnostic,
} from '@repo/crystal-format';
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import {
  countRoundedGeometry,
  parseErrorMessage,
  type CrystalImportError,
} from '../crystalImportReport';

export type PreparedCrystalImport =
  | {
      readonly ok: true;
      readonly images: CrystalBundle['images'];
      readonly fonts: CrystalBundle['fonts'];
      readonly assets: AssetRestorePlan;
      /** Position/size values the engine will round to whole pixels on write. */
      readonly roundedGeometry: number;
    }
  | {
      readonly ok: false;
      readonly code: CrystalImportError['code'];
      readonly message: string;
      readonly diagnostics: readonly ParseDiagnostic[];
    };

/** A run of the patch from an empty document, in order. */
export interface CrystalPatchPart {
  readonly ops: readonly CrystalPatchOp[];
}

/** Ops per part: each part is read on the editor's thread in a task of its own. */
const OPS_PER_PART = 500;

export const prepareCrystalImportTask = defineBackgroundTask<
  ArrayBuffer,
  PreparedCrystalImport,
  CrystalPatchPart
>({
  name: 'crystal-file/prepare-import',
  readsWholeDocument: true,
  run(bytes, { emit }) {
    const unpacked = unpack(new Uint8Array(bytes), { forImport: true });
    if (!unpacked.ok)
      return refused(
        unpacked.reason === 'too-large' ? 'too-large' : 'container',
        `Not a valid .crystal file: ${unpacked.error}`,
      );
    const parsed = parse(unpacked.bundle.text, { mode: 'strict' });
    if (!parsed.ok)
      return refused(
        'parse',
        parseErrorMessage(parsed.diagnostics),
        parsed.diagnostics,
      );
    // A workspace with no page is one the editor cannot open.
    if (parsed.doc.pages.length === 0)
      return refused('parse', 'design.crystal has no pages');
    const patch = diff(emptyDocument(), parsed.doc);
    for (let at = 0; at < patch.length; at += OPS_PER_PART)
      emit({ ops: patch.slice(at, at + OPS_PER_PART) });
    const { images, fonts } = unpacked.bundle;
    const buffers = new Set<ArrayBuffer>();
    for (const bytes of images.values())
      if (bytes.buffer instanceof ArrayBuffer) buffers.add(bytes.buffer);
    for (const font of fonts)
      if (font.bytes.buffer instanceof ArrayBuffer)
        buffers.add(font.bytes.buffer);
    return {
      output: {
        ok: true,
        images,
        fonts,
        assets: planAssetRestore(images, parsed.doc),
        roundedGeometry: countRoundedGeometry(parsed.doc),
      },
      transfer: [...buffers],
    };
  },
});

function refused(
  code: CrystalImportError['code'],
  message: string,
  diagnostics: readonly ParseDiagnostic[] = [],
) {
  return { output: { ok: false, code, message, diagnostics } as const };
}
