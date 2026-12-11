/**
 * The product modules scenes import, as esbuild and Vitest resolve `@/` to
 * packages/client/product/src. The landing's own type check stops here instead
 * of following the product into the renderer and engine; keep these
 * signatures in step with the modules they name.
 */
declare module '@/features/agent/ui/agentCanvasMotion' {
  export type AgentScanOperation = 'read' | 'look' | 'review';
  export const AGENT_CANVAS_SCAN_MS: Record<AgentScanOperation, number>;
  export interface AgentCanvasMotion {
    readonly element: SVGGElement;
    paint(quad: ReadonlyArray<{ x: number; y: number }>): void;
    dispose(): void;
  }
  export function createAgentCanvasMotion(
    defs: SVGDefsElement,
    clipId: string,
    operation: AgentScanOperation,
  ): AgentCanvasMotion;
}

declare module '@/features/agent/ui/insert-reveal/InsertedContentReveal' {
  export const INSERTED_CONTENT_FADE_MS: number;
}
