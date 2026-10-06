import type { StarterKitDefinition } from './types';

/** A small illustrative kit; these colors are not a complete design system. */
export const CRYSTAL_BASICS: StarterKitDefinition = {
  id: 'crystal-basics',
  name: 'Crystal Basics',
  description: 'Small example colors, spacing, radii and typography.',
  core: [
    { path: 'palette.blue.500', value: { type: 'color', source: '#3b5bfdff' } },
    { path: 'palette.gray.100', value: { type: 'color', source: '#f3f4f6ff' } },
    { path: 'palette.gray.500', value: { type: 'color', source: '#6b7280ff' } },
    { path: 'palette.gray.900', value: { type: 'color', source: '#111318ff' } },
    { path: 'palette.white', value: { type: 'color', source: '#ffffffff' } },
    { path: 'spacing.xs', value: { type: 'spacing', source: '4' } },
    { path: 'spacing.sm', value: { type: 'spacing', source: '8' } },
    { path: 'spacing.md', value: { type: 'spacing', source: '16' } },
    { path: 'spacing.lg', value: { type: 'spacing', source: '24' } },
    { path: 'spacing.xl', value: { type: 'spacing', source: '32' } },
    { path: 'radius.sm', value: { type: 'borderRadius', source: '4' } },
    { path: 'radius.md', value: { type: 'borderRadius', source: '8' } },
    { path: 'radius.lg', value: { type: 'borderRadius', source: '16' } },
    { path: 'font.size.sm', value: { type: 'fontSize', source: '12' } },
    { path: 'font.size.md', value: { type: 'fontSize', source: '16' } },
    { path: 'font.size.lg', value: { type: 'fontSize', source: '24' } },
    { path: 'font.size.xl', value: { type: 'fontSize', source: '32' } },
    {
      path: 'typography.heading',
      value: {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '32',
          fontWeight: '600',
          lineHeight: '40',
          letterSpacing: '0',
        },
      },
    },
    {
      path: 'typography.body',
      value: {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '16',
          fontWeight: '400',
          lineHeight: '24',
          letterSpacing: '0',
        },
      },
    },
  ],
  modes: {
    light: [
      { path: 'color.bg', value: { type: 'color', source: '{palette.white}' } },
      {
        path: 'color.text',
        value: { type: 'color', source: '{palette.gray.900}' },
      },
      {
        path: 'color.accent',
        value: { type: 'color', source: '{palette.blue.500}' },
      },
    ],
    dark: [
      {
        path: 'color.bg',
        value: { type: 'color', source: '{palette.gray.900}' },
      },
      {
        path: 'color.text',
        value: { type: 'color', source: '{palette.gray.100}' },
      },
      {
        path: 'color.accent',
        value: { type: 'color', source: '{palette.blue.500}' },
      },
    ],
  },
};
