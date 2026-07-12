import type { SceneGraph } from '../scene/SceneGraph';
import type { VariableStore } from '../variables/VariableStore';

export interface HeadlessDocument {
  readonly graph: SceneGraph;
  readonly variables: VariableStore;
  readonly disposed: boolean;
  dispose(): void;
}
