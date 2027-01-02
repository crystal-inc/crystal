import { config as node } from '@repo/eslint-config/node';

export default [
  ...node,
  // Code the boundary check reads as its input, violations included.
  { ignores: ['**/__tests__/fixtures/**'] },
];
