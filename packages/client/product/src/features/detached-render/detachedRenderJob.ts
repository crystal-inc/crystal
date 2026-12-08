import type { UsedFont } from '@repo/engine/nodes';
import type { ExportReport } from '@repo/engine/export';
import type {
  LocalAgentEditorRequest,
  LocalAgentEditorWorkObserver,
  LocalAgentRenderResult,
} from '@repo/api-contracts/local-ai/helper';
import type { SceneFonts } from './scene/sceneFonts';

/** An agent's look: the requested roots of a design drawn as one fitted picture. */
export type LookRenderJob = Extract<LocalAgentEditorRequest, { op: 'render' }>;

/** One root of a design exported as a file, exactly as Crystal's export makes it. */
export interface DesignExportJob {
  readonly op: 'export';
  readonly documentId: string;
  /** The design in `.crystal` text: the root, its page layout and the components it uses. */
  readonly crystal: string;
  readonly rootId: string;
  readonly format: 'png' | 'jpg' | 'pdf';
  readonly scale: number;
  readonly contentsOnly: boolean;
  /** JPEG quality `1..=100`; ignored by the other formats. */
  readonly quality?: number;
}

export type DesignExportResult =
  | {
      readonly op: 'export';
      readonly ok: true;
      readonly format: DesignExportJob['format'];
      readonly bytes: Uint8Array;
      /** What the format could not express; `vector` outcomes are faithful. */
      readonly report: ExportReport;
    }
  | {
      readonly op: 'export';
      readonly ok: false;
      readonly reason:
        | 'empty-scope'
        | 'nothing-painted'
        | 'too-large'
        | 'render-failed'
        | 'renderer-unavailable'
        | 'timeout';
      readonly detail: string;
    };

/** Work a detached render does: a design drawn by a render-core of its own, never the canvas. */
export type DetachedRenderJob = LookRenderJob | DesignExportJob;

export type DetachedRenderResult<J extends DetachedRenderJob> =
  J extends LookRenderJob ? LocalAgentRenderResult : DesignExportResult;

/** Only resource bytes cross from the open document into a realm that renders elsewhere. */
export interface DetachedRenderEditorAccess {
  residentFonts(tuples: readonly UsedFont[]): SceneFonts;
  images(key: string): Promise<Uint8Array | undefined>;
}

/** A host's render of one job away from the editor's interaction thread; answers that job's `op`. */
export type RenderDetachedOffThread = (
  job: DetachedRenderJob,
  editor: DetachedRenderEditorAccess,
  signal: AbortSignal,
  observer?: LocalAgentEditorWorkObserver,
) => Promise<LocalAgentRenderResult | DesignExportResult>;
