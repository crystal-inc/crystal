import type { SceneGraph } from '../scene/SceneGraph';
import type { VariableStore } from '../variables/VariableStore';

export interface HeadlessDocument {
  graph: SceneGraph;
  variables: VariableStore;
  disposed: boolean;
  dispose(): void;
}
