import { memo } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import { ELEMENT_SECTIONS, type SectionType } from '../sections/config';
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
  node: BaseNode;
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

export default memo(function NodeProperties({ node }: SectionProps) {
  const sections = ELEMENT_SECTIONS[node.type];

  return (
    <>
      {sections.map((config) => {
        const Component = SECTION_RENDERERS[config.type];
        return <Component key={config.type} node={node} />;
      })}
    </>
  );
});
