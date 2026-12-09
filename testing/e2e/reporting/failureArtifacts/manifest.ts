/**
 * The versioned index a failed test attempt leaves behind. One manifest per
 * attempt names every other artifact it wrote (kind + path + byte size), the
 * exact synchronized input that was driven, the observed renderer, and the
 * viewport window — enough to reconstruct the failure without rerunning.
 *
 * The manifest owns no IO: `buildFailureArtifactManifest` is a pure assembler
 * over inputs the collector has already gathered, so the shape is unit-testable
 * without a WebDriver session.
 */
import type { ActionTraceEntry } from '../../harness/core/input/actionTrace.ts';
import type { Rect } from '../../harness/core/input/input.ts';
import type { E2ETarget } from '../../harness/core/runtime/target.ts';

export interface FailureArtifactFile {
  readonly kind: string;
  readonly relativePath: string;
  readonly bytes: number;
}

export interface FailureArtifactManifestV1 {
  readonly version: 1;
  readonly target: E2ETarget;
  readonly test: {
    readonly specFile: string;
    readonly fullTitle: string;
    readonly attempt: number;
    readonly durationMs: number;
  };
  readonly renderer: {
    // Sourced from the target union so a new renderer key never drifts a
    // duplicated literal here.
    readonly expected: E2ETarget['renderer'];
    readonly observedLabel: string;
  };
  readonly files: readonly FailureArtifactFile[];
  readonly inputActions: readonly ActionTraceEntry[];
  readonly viewport: { readonly window: Rect; readonly dpr: number | null };
}

export interface FailureArtifactManifestInput {
  readonly target: Readonly<E2ETarget>;
  readonly specFile: string;
  readonly fullTitle: string;
  readonly attempt: number;
  readonly durationMs: number;
  readonly observedRendererLabel: string;
  readonly files: readonly FailureArtifactFile[];
  readonly inputActions: readonly ActionTraceEntry[];
  /** Window rect when the driver reported it; a zero rect stands in otherwise. */
  readonly window: Rect | null;
  readonly dpr: number | null;
}

const ZERO_RECT: Rect = Object.freeze({ x: 0, y: 0, width: 0, height: 0 });

export function buildFailureArtifactManifest(
  input: FailureArtifactManifestInput,
): FailureArtifactManifestV1 {
  return {
    version: 1,
    target: input.target,
    test: {
      specFile: input.specFile,
      fullTitle: input.fullTitle,
      attempt: input.attempt,
      durationMs: input.durationMs,
    },
    renderer: {
      expected: input.target.renderer,
      observedLabel: input.observedRendererLabel,
    },
    files: input.files.map((file) => ({
      kind: file.kind,
      relativePath: file.relativePath,
      bytes: file.bytes,
    })),
    inputActions: [...input.inputActions],
    viewport: {
      window: input.window ?? ZERO_RECT,
      dpr: input.dpr,
    },
  };
}
