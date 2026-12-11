import type { JSX } from 'react';
import { CrystalMark } from '../crystal-mark';
import { GrainFog, type GrainFogSettings } from '../grain-fog';

/**
 * The cover's fog: the MCP card's, deep and sparse, so the editor's corner
 * stays the cover's subject. The calm, clear of fog, lies behind it.
 */
const COVER_FOG: GrainFogSettings = {
  calmPoint: [0.3, 0.72],
  calmRadius: 260,
  calmStrength: 85,
  depth: 80,
  fogAmount: 55,
  fogScale: 200,
  grain: 45,
};

/**
 * A post's cover, in the brand's own material: the editor's top left corner
 * (title bar, tabs, layers) rising out of the cobalt fog the landing's MCP
 * card is drawn in, the mark above it. Shared by the index cards and the post
 * page; the corner is sized to the cover's own width.
 */
export function PostCover({ className }: { className?: string }): JSX.Element {
  return (
    <div
      aria-hidden='true'
      className={className ? `post-cover ${className}` : 'post-cover'}
    >
      <GrainFog className='post-cover-fog' settings={COVER_FOG} />
      <CrystalMark className='post-cover-mark' solid />
      <span className='post-cover-editor' />
    </div>
  );
}
