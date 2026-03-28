import { useSelection } from '@/features/editor/core/hooks/useSelection'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { useSceneActions } from '@/features/editor/core/hooks/useScene'
import {
  hasFill,
  hasStroke,
  hasCornerRadius,
  hasText,
  hasEffects,
  hasArrowheads,
  hasImage,
} from '@/features/editor/core/constants/elementSections'
import { Properties } from '@/features/editor/ui/properties'
import { NodeNameInput } from '@/features/editor/ui/properties/sections/NodeNameInput'
import { FramePresetsGrid } from '@/features/editor/ui/properties/sections/FramePresetsGrid'
import { MultiSelectionInfo } from '@/features/editor/ui/properties/sections/MultiSelectionInfo'
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs'
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs'
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs'
import { CornerRadiusInputs } from '@/features/editor/ui/properties/sections/CornerRadiusInputs'
import { TextInputs } from '@/features/editor/ui/properties/sections/TextInputs'
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs'
import { AppearanceInputs } from '@/features/editor/ui/properties/sections/AppearanceInputs'
import { ArrowheadInputs } from '@/features/editor/ui/properties/sections/ArrowheadInputs'
import { ImageInputs } from '@/features/editor/ui/properties/sections/ImageInputs'
import { BackgroundInputs } from '@/features/editor/ui/properties/sections/BackgroundInputs'
import PathEditSection from '@/features/editor/ui/properties/sections/PathEditSection'
import { PencilSmoothingSlider } from '@/features/editor/ui/properties/sections/PencilSmoothingSlider'

export function FigmaPropertiesPanel() {
  const { selectedIds, editingPathId } = useSelection()
  const { activeTool } = useTool()
  const { getNode } = useSceneActions()

  // Path edit mode — show path vertex editor
  if (editingPathId) return <PathEditSection />

  if (selectedIds.size === 0) {
    if (activeTool === 'frame') return <FramePresetsGrid />
    return <BackgroundInputs />
  }

  if (selectedIds.size > 1)
    return <MultiSelectionInfo count={selectedIds.size} />

  const nodeId = [...selectedIds][0]
  const node = getNode(nodeId)
  if (!node) return null

  return (
    <Properties.Stack>
      <NodeNameInput nodeId={node.id} />
      <TransformInputs nodeId={node.id} />
      {hasFill(node) && <FillInputs nodeId={node.id} />}
      {hasStroke(node) && <StrokeInputs nodeId={node.id} />}
      {hasCornerRadius(node) && <CornerRadiusInputs nodeId={node.id} />}
      {hasText(node) && <TextInputs nodeId={node.id} />}
      {hasEffects(node) && <EffectsInputs nodeId={node.id} />}
      <AppearanceInputs nodeId={node.id} />
      {hasArrowheads(node) && <ArrowheadInputs nodeId={node.id} />}
      {hasImage(node) && <ImageInputs nodeId={node.id} />}
      <PencilSmoothingSlider />
    </Properties.Stack>
  )
}
