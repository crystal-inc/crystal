import { ELEMENT_SECTIONS, type SectionType } from '@/features/editor/core/constants/elementSections';
import type { NodeType } from '@repo/engine/nodes';
import TransformSection from '../sections/TransformSection';
import FillSection from '../sections/FillSection';
import StrokeSection from '../sections/StrokeSection';
import CornerRadiusSection from '../sections/CornerRadiusSection';
import EffectsSection from '../sections/EffectsSection';
import AppearanceSection from '../sections/AppearanceSection';
import TextSection from '../sections/TextSection';
import ArrowheadsSection from '../sections/ArrowheadsSection';
import ImageSection from '../sections/ImageSection';

export interface SectionProps {
  nodeId: string;
}

const SECTION_RENDERERS: Record<SectionType, React.FC<SectionProps>> = {
  transform: TransformSection,
  fill: FillSection,
  stroke: StrokeSection,
  cornerRadius: CornerRadiusSection,
  effects: EffectsSection,
  appearance: AppearanceSection,
  text: TextSection,
  arrowheads: ArrowheadsSection,
  image: ImageSection,
};

interface NodePropertiesProps {
  nodeId: string;
  nodeType: string;
}

export default function NodeProperties({ nodeId, nodeType }: NodePropertiesProps) {
  const sections = ELEMENT_SECTIONS[nodeType as NodeType];
  if (!sections) return null;

  return (
    <>
      {sections.map((config) => {
        const Component = SECTION_RENDERERS[config.type];
        return <Component key={config.type} nodeId={nodeId} />;
      })}
    </>
  );
}
