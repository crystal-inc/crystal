import type { SceneSnapshot } from '@repo/engine/scene';
import type { VariableStoreSnapshot } from '@repo/engine/variables';

export interface WorkspaceSnapshot {
  scene: SceneSnapshot;
  variables: VariableStoreSnapshot;
  timestamp: number;
  label: string;
}
