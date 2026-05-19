import {
  useSelectedIds,
  useEditingPathId,
  useActiveTool,
  useSceneActions,
} from '@/features/editor/core/hooks';
import {
  hasFill,
  hasStroke,
  hasCornerRadius,
  hasText,
  hasEffects,
  hasArrowheads,
  hasImage,
} from '@/features/editor/core/constants';
import { hasComponent } from '@repo/engine/nodes';
import { Properties } from '@/features/editor/ui/properties';
import {
  NodeNameInput,
  FramePresetsGrid,
  MultiSelectionInfo,
  TransformInputs,
  FillInputs,
  StrokeInputs,
  CornerRadiusInputs,
  TextInputs,
  EffectsInputs,
  AppearanceInputs,
  ArrowheadInputs,
  ImageInputs,
  PageSection,
  VariablesSection,
  PreferencesSection,
  PathEditSection,
  ComponentSection,
  ModeOverrideSection,
  LayoutChildInputs,
} from '@/features/editor/ui/properties/sections'

export function PrimaryPropertiesPanel() {
  const selectedIds = useSelectedIds();
  const editingPathId = useEditingPathId();
  const { activeTool } = useActiveTool();
  const { getNode } = useSceneActions();

  // Path edit mode — show path vertex editor
  if (editingPathId)
    return (
      <div className='pt-3'>
        <PathEditSection />
      </div>
    );

  if (selectedIds.size === 0) {
    if (activeTool === 'frame')
      return (
        <div className='pt-3'>
          <FramePresetsGrid />
        </div>
      );
    // Document-level inspector. Sections mirror the selected-node panel
    // grammar (Section + chevron + optional action), so empty state and
    // selected state feel like one coherent system.
    return (
      <Properties.Stack>
        <PageSection />
        <VariablesSection />
        <PreferencesSection />
      </Properties.Stack>
    );
  }

  if (selectedIds.size > 1)
    return (
      <div className='pt-3'>
        <MultiSelectionInfo count={selectedIds.size} />
      </div>
    );

  const nodeId = [...selectedIds][0];
  const node = getNode(nodeId);
  if (!node) return null;

  // TODO: grow this list as new node-type-specific sections are added
  // (slices, sections, variables, …). Consider a data-driven registry if it
  // keeps expanding.
  return (
    <Properties.Stack>
      <NodeNameInput nodeId={node.id} />
      <ComponentSection nodeId={node.id} />
      <TransformInputs nodeId={node.id} />
      <LayoutChildInputs nodeId={node.id} />
      {hasFill(node) && <FillInputs nodeId={node.id} />}
      {hasStroke(node) && <StrokeInputs nodeId={node.id} />}
      {hasCornerRadius(node) && <CornerRadiusInputs nodeId={node.id} />}
      {hasText(node) && <TextInputs nodeId={node.id} />}
      {hasEffects(node) && <EffectsInputs nodeId={node.id} />}
      {hasComponent(node, 'children') && <ModeOverrideSection nodeId={node.id} />}
      <AppearanceInputs nodeId={node.id} />
      {hasArrowheads(node) && <ArrowheadInputs nodeId={node.id} />}
      {hasImage(node) && <ImageInputs nodeId={node.id} />}
    </Properties.Stack>
  );
}
