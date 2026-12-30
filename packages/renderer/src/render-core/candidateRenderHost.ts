import type { ExportReport, ExportResult } from '@repo/engine/export';
import type { SceneGraph } from '@repo/engine/scene';
import type {
  CandidateRendererIdentityV1,
  CandidateRenderRequiredResourceV1,
  CandidateRenderResourceAcknowledgementV1,
  CandidateRenderSettleBudgetV1,
  CandidateRenderSettleEvidenceV1,
  CandidateRenderDiagnosticV1,
  CandidateRenderRootSelectionV1,
} from './candidateRenderContracts';
import type { ExportNodeOptions } from './readback/ExportChannel';
import type { FrozenSceneResourceSourceV1 } from './SceneResourceSource';
import type { SceneRasterizerViewportV1 } from './SceneRasterizer';
import type { CandidateRenderGeometryResultV1 } from './candidateRenderGeometry';
import type {
  ProgramNotDrawn,
  SceneProgramRegistration,
} from './channels/scenePrograms';

export interface SceneRasterizerRootBoundsV1 {
  readonly rootId: string;
  readonly bounds: { readonly width: number; readonly height: number };
}

export interface SceneRasterizerRegisterResourcesInputV1 {
  readonly graph: SceneGraph;
  readonly requiredResources: readonly CandidateRenderRequiredResourceV1[];
  readonly source: FrozenSceneResourceSourceV1;
  readonly signal: AbortSignal;
  readonly remainingMs: number;
}

export interface SceneRasterizerPrepareGeometryInputV1 {
  readonly signal: AbortSignal;
  readonly remainingMs: number;
}

export interface SceneRasterizerApplySnapshotInputV1 {
  readonly selection: CandidateRenderRootSelectionV1;
  readonly fittedSelection?: boolean;
  readonly viewport: SceneRasterizerViewportV1;
  readonly signal: AbortSignal;
  readonly remainingMs: number;
}

export interface SceneRasterizerApplySnapshotResultV1 {
  readonly rootBounds: readonly SceneRasterizerRootBoundsV1[];
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
}

export interface SceneRasterizerSettleRenderInputV1 {
  readonly budget: CandidateRenderSettleBudgetV1;
  readonly signal: AbortSignal;
}

export interface SceneRasterizerHostReadinessV1 {
  registerResources(
    input: SceneRasterizerRegisterResourcesInputV1,
  ):
    | readonly CandidateRenderResourceAcknowledgementV1[]
    | Promise<readonly CandidateRenderResourceAcknowledgementV1[]>;
  prepareGeometry(
    input: SceneRasterizerPrepareGeometryInputV1,
  ): CandidateRenderGeometryResultV1 | Promise<CandidateRenderGeometryResultV1>;
  applySnapshot(
    input: SceneRasterizerApplySnapshotInputV1,
  ):
    | SceneRasterizerApplySnapshotResultV1
    | Promise<SceneRasterizerApplySnapshotResultV1>;
  settleRender(
    input: SceneRasterizerSettleRenderInputV1,
  ): CandidateRenderSettleEvidenceV1 | Promise<CandidateRenderSettleEvidenceV1>;
}

export interface SceneRasterizerOrderedRootExportV1 {
  readonly rootId: string;
  readonly pngBytes: Uint8Array;
  readonly report: ExportReport;
}

export interface SceneRasterizerComposeResultV1 {
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
}

export interface SceneRasterizerExportChannelV1 {
  /** A selected root as PNG (a look's parts, or a file), JPG or PDF (a file). */
  exportNode(
    nodeId: string,
    options: ExportNodeOptions,
  ): ExportResult | Promise<ExportResult>;
}

export interface SceneRasterizerCaptureV1 {
  readonly exportChannel: SceneRasterizerExportChannelV1;
  /** Render selected roots together so shared device pixels have one raster owner. */
  exportSelectionPng?(
    viewport: SceneRasterizerViewportV1,
    signal: AbortSignal,
    remainingMs: number,
  ): SceneRasterizerComposeResultV1 | Promise<SceneRasterizerComposeResultV1>;
  composePng(
    roots: readonly SceneRasterizerOrderedRootExportV1[],
    viewport: SceneRasterizerViewportV1,
    signal: AbortSignal,
  ): SceneRasterizerComposeResultV1 | Promise<SceneRasterizerComposeResultV1>;
}

export interface SceneRasterizerHostSessionV1 {
  readonly renderer: CandidateRendererIdentityV1;
  readonly readiness: SceneRasterizerHostReadinessV1;
  readonly capture: SceneRasterizerCaptureV1;
  dispose(): void | Promise<void>;
}

export interface SceneRasterizerHostFactoryV1 {
  createSession(
    signal: AbortSignal,
  ): SceneRasterizerHostSessionV1 | Promise<SceneRasterizerHostSessionV1>;
  /**
   * Compile program definitions (their registration payloads, from
   * `createScenePrograms`) in a render-core of this host's own that draws
   * nothing and is gone afterwards, and answer one entry per definition it
   * refused, with render-core's reason. Rejects when the check could not run;
   * an empty answer means every definition compiled. Optional: a host without
   * it cannot verify programs.
   */
  compilePrograms?(
    registrations: readonly SceneProgramRegistration[],
    signal: AbortSignal,
  ): Promise<readonly ProgramNotDrawn[]>;
}
