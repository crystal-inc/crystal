import type {
  LocalAgentEditorError,
  LocalAgentEditorWorkObservation,
  LocalAgentGeometryResult,
} from '@repo/api-contracts/local-ai/helper';
import type { UsedFontUsage } from '@repo/engine/nodes';
import type { LocalGeometryRequest } from '@repo/product/isolated-geometry';
import type {
  NativeGeometryFontCursor,
  NativeGeometryFontPacket,
} from '../render-core/nativeGeometryFonts';

export type GeometryWorkerCommand =
  | {
      type: 'measure';
      id: number;
      request: LocalGeometryRequest;
      observe: boolean;
    }
  /** `null` withdraws the request: the fonts cannot be replicated or it was abandoned. */
  | { type: 'fonts'; id: number; packet: NativeGeometryFontPacket | null }
  /** Abandon a measurement. The worker still answers it, so the client knows it is idle. */
  | { type: 'cancel'; id: number }
  /** Replay the canvas fonts ahead of the first measurement. */
  | { type: 'prime'; id: number; packet: NativeGeometryFontPacket };

/** Every terminal reply carries the font state the worker now holds. */
export type GeometryWorkerReply =
  | { type: 'ready' }
  | { type: 'fonts-needed'; id: number; usages: readonly UsedFontUsage[] }
  | { type: 'observation'; id: number; event: LocalAgentEditorWorkObservation }
  | {
      type: 'result';
      id: number;
      result: LocalAgentGeometryResult | null;
      cursor: NativeGeometryFontCursor | null;
    }
  | { type: 'primed'; id: number; cursor: NativeGeometryFontCursor | null }
  | {
      type: 'error';
      id: number;
      code: LocalAgentEditorError['code'];
      detail: string;
      /** The worker's state can no longer be trusted, e.g. a failed font replay. */
      fatal: boolean;
      cursor: NativeGeometryFontCursor | null;
    };
