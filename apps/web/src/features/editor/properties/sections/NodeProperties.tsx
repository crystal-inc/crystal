import { memo } from 'react';
import type { SceneNode } from '@repo/engine/nodes';
import { ELEMENT_SECTIONS, type SectionType } from './config';
import TransformSection from './TransformSection';
import FillSection from './FillSection';
import StrokeSection from './StrokeSection';
import CornerRadiusSection from './CornerRadiusSection';
import EffectsSection from './EffectsSection';
import AppearanceSection from './AppearanceSection';
import TextSection from './TextSection';
import ArrowheadsSection from './ArrowheadsSection';
import ImageSection from './ImageSection';

export interface SectionProps {
  node: SceneNode;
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
