import type { GalleryVisual, VisualCrop } from './landing-types';

export const workflowVisuals = Object.freeze<readonly VisualCrop[]>([
  { src: '/crystal-editor.png', position: '50% 8%', scale: 1 },
  { src: '/crystal-agent.png', position: '50% 16%', scale: 1 },
  { src: '/crystal-editor.png', position: '50% 92%', scale: 1.12 },
  { src: '/crystal-agent.png', position: '72% 48%', scale: 1.08 },
]);

export const platformVisuals = Object.freeze<readonly VisualCrop[]>([
  { src: '/crystal-editor.png', position: '50% 10%', scale: 1 },
  { src: '/crystal-agent.png', position: '65% 40%', scale: 1.1 },
  { src: '/crystal-editor.png', position: '22% 92%', scale: 1.18 },
  { src: '/crystal-agent.png', position: '84% 18%', scale: 1.16 },
  { src: '/crystal-editor.png', position: '78% 88%', scale: 1.22 },
]);

export const galleryVisuals = Object.freeze<readonly GalleryVisual[]>([
  { kind: 'product', src: '/crystal-editor.png', position: '50% 80%', span: 'lead' },
  { kind: 'artwork', motif: 'type', span: 'portrait' },
  { kind: 'artwork', motif: 'contour', span: 'portrait' },
  { kind: 'product', src: '/crystal-agent.png', position: '54% 20%', span: 'wide' },
  { kind: 'artwork', motif: 'mark', span: 'portrait' },
  { kind: 'product', src: '/crystal-editor.png', position: '18% 90%', span: 'portrait' },
  { kind: 'artwork', motif: 'grid', span: 'wide' },
  { kind: 'product', src: '/crystal-agent.png', position: '82% 44%', span: 'wide' },
]);

export const proofVisuals = Object.freeze<readonly VisualCrop[]>([
  { src: '/crystal-editor.png', position: '50% 88%', scale: 1.08 },
  { src: '/crystal-agent.png', position: '50% 18%', scale: 1 },
  { src: '/crystal-editor.png', position: '18% 15%', scale: 1.2 },
]);
