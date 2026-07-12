import type { SceneGraph } from '../scene/SceneGraph';
import type { VariableStore } from '../variables/VariableStore';

export interface HeadlessDocument {
  readonly graph: SceneGraph;
  readonly variables: VariableStore;
  readonly disposed: boolean;
  dispose(): void;
}

export interface SvgExportIssue {
  readonly code: 'missing-node' | 'unsupported-node' | 'unsupported-component';
  readonly nodeId: string;
  readonly detail: string;
}

export interface SvgExportResult {
  readonly svg: string;
  readonly issues: readonly SvgExportIssue[];
}
