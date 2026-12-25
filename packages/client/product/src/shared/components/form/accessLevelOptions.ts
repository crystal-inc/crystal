import type { AccessLevel } from '@repo/api-contracts';

/** What a person may do with a project or a file, as every form offers it. */
export const ACCESS_LEVEL_OPTIONS: {
  readonly value: AccessLevel;
  readonly label: string;
}[] = [
  { value: 'view', label: 'Can view' },
  { value: 'edit', label: 'Can edit' },
];
