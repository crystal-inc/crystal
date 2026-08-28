import type {
  GalleryVisual,
  PlatformVisual,
  ProofVisual,
  WorkflowVisual,
} from './landing-types';

export const workflowVisuals = Object.freeze<readonly WorkflowVisual[]>([
  {
    kind: 'single',
    crop: { src: '/crystal-editor.png', position: '50% 8%', scale: 1 },
  },
  {
    kind: 'single',
    crop: { src: '/crystal-agent.png', position: '50% 16%', scale: 1 },
  },
  {
    kind: 'single',
    crop: { src: '/crystal-editor.png', position: '50% 92%', scale: 1.12 },
  },
  {
    kind: 'connection',
    editor: { src: '/crystal-editor.png', position: '50% 38%', scale: 1.04 },
    agent: { src: '/crystal-agent.png', position: '72% 48%', scale: 1.08 },
  },
]);

export const platformVisuals = Object.freeze<readonly PlatformVisual[]>([
  {
    kind: 'product',
    crop: { src: '/crystal-editor.png', position: '50% 10%', scale: 1 },
  },
  {
    kind: 'product',
    crop: { src: '/crystal-agent.png', position: '65% 40%', scale: 1.1 },
  },
  {
    kind: 'product',
    crop: { src: '/crystal-editor.png', position: '22% 92%', scale: 1.18 },
  },
  { kind: 'abstract', motif: 'type' },
  { kind: 'abstract', motif: 'grid' },
  { kind: 'abstract', motif: 'radial' },
  {
    kind: 'product',
    crop: { src: '/crystal-agent.png', position: '84% 18%', scale: 1.16 },
  },
  {
    kind: 'product',
    crop: { src: '/crystal-editor.png', position: '78% 88%', scale: 1.22 },
  },
  { kind: 'abstract', motif: 'contour' },
  { kind: 'abstract', motif: 'timeline' },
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

export const proofVisuals = Object.freeze<readonly ProofVisual[]>([
  {
    kind: 'process',
    states: [
      { src: '/crystal-editor.png', position: '50% 78%', scale: 1.08 },
      { src: '/crystal-agent.png', position: '50% 18%', scale: 1.04 },
      { src: '/crystal-editor.png', position: '20% 92%', scale: 1.16 },
    ],
  },
  {
    kind: 'professional',
    crop: { src: '/crystal-agent.png', position: '50% 18%', scale: 1 },
  },
  {
    kind: 'community',
    fragments: [
      { src: '/crystal-editor.png', position: '18% 15%', scale: 1.2 },
      { src: '/crystal-agent.png', position: '76% 42%', scale: 1.12 },
    ],
  },
]);
