import { expect, it } from 'vitest';
import {
  AgentCodeProjectInputSchema,
  CodeProjectLocalInputSchema,
  CodeProjectResultSchema,
} from './code-project';
import { CodeProjectCallSchema } from './code-project-wire';

const design = { kind: 'node', pageId: 'page', nodeId: 'frame' } as const;
const save = {
  action: 'save_sync',
  projectId: 'attachment',
  design,
  targetId: 'web/home',
  location: '/home',
  files: ['src/Home.tsx'],
} as const;
const designFingerprint = 'a'.repeat(64);

it('separates model input from the trusted scope and design observation on the wire', () => {
  expect(AgentCodeProjectInputSchema.parse(save)).toEqual(save);
  expect(
    AgentCodeProjectInputSchema.safeParse({ ...save, designFingerprint })
      .success,
  ).toBe(false);
  expect(
    AgentCodeProjectInputSchema.safeParse({
      ...save,
      design: { kind: 'token', setId: 'colors', path: 'background' },
    }).success,
  ).toBe(true);
  expect(CodeProjectLocalInputSchema.safeParse(save).success).toBe(false);
  const call = {
    workspaceId: 'document',
    operationId: 'call',
    input: { ...save, designFingerprint },
  };
  expect(CodeProjectCallSchema.parse(JSON.parse(JSON.stringify(call)))).toEqual(
    call,
  );
  expect(
    CodeProjectResultSchema.safeParse({
      status: 'in_sync',
      targets: [
        {
          targetId: save.targetId,
          location: save.location,
          files: save.files,
          verification: 'matches',
        },
      ],
    }).success,
  ).toBe(true);
});

it.each([
  '/etc/passwd',
  'C:/src.ts',
  'src/../escape.ts',
  'src\\file.ts',
  'src//file.ts',
  'a/.git/config',
  'x/ . /file.ts',
])('refuses a non-portable tracked path %s at the agent boundary', (file) =>
  expect(
    AgentCodeProjectInputSchema.safeParse({ ...save, files: [file] }).success,
  ).toBe(false),
);
