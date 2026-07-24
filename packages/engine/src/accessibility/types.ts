import type { TransformComponent } from '../nodes';
import type { AccessibleSceneRole } from '../nodes/typeConfig';

export interface AccessibilityRuntimeState {
  selected: boolean;
  editing: boolean;
}

export interface AccessibleSceneNode {
  id: string;
  parentId: string | null;
  name: string;
  role: AccessibleSceneRole;
  hidden: boolean;
  disabled: boolean;
  selected: boolean;
  editing: boolean;
  textEditable: boolean;
  clipsChildren: boolean;
  localTransform: Readonly<TransformComponent>;
}
