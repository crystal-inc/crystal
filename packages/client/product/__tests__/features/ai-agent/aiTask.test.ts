import { describe, expect, it } from 'vitest';
import {
  createAiTask,
  availableAiTaskModels,
  selectAiTaskModel,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';

const models = [
  {
    id: 'claude-sonnet',
    displayName: 'Claude Sonnet',
    continuationFamily: 'claude',
  },
  {
    id: 'claude-opus',
    displayName: 'Claude Opus',
    continuationFamily: 'claude',
  },
];

describe('AI task model selection', () => {
  it('defaults new conversations to GPT-5.6 Luna regardless of catalogue order', () => {
    expect(
      createAiTask({
        id: 'task-luna',
        availableModels: [
          ...models,
          { id: 'gpt-5.6-luna', displayName: 'GPT-5.6 Luna' },
        ],
      })?.selectedModel,
    ).toBe('gpt-5.6-luna');
  });

  it('creates a task with the first available model and refuses creation without one', () => {
    expect(createAiTask({ id: 'task-1', availableModels: models })).toEqual({
      id: 'task-1',
      title: 'Untitled task',
      messages: [],
      selectedModel: 'claude-sonnet',
    });
    expect(createAiTask({ id: 'task-2', availableModels: [] })).toBeNull();
  });

  it('accepts any available model throughout the conversation', () => {
    const task: AiTask = {
      id: 'task-1',
      title: 'Untitled task',
      messages: [],
      selectedModel: 'claude-sonnet',
    };

    const selected = selectAiTaskModel(task, 'claude-opus', models);
    expect(selected.selectedModel).toBe('claude-opus');
    expect(selectAiTaskModel(selected, 'missing-model', models)).toBe(selected);

    const started = {
      ...selected,
      messages: [
        { id: 'message-1', turnId: 'turn-1', role: 'user', content: 'Start' },
      ] as const,
    };
    expect(
      selectAiTaskModel(started, 'claude-sonnet', models).selectedModel,
    ).toBe('claude-sonnet');
  });
});

it('allows compatible model changes in a saved conversation and keeps other providers available to new tasks', () => {
  const catalogue = [
    {
      id: 'gpt-5.6-luna',
      displayName: 'Luna',
      continuationFamily: 'codex-cli',
    },
    { id: 'gpt-5.6-sol', displayName: 'Sol', continuationFamily: 'codex-cli' },
    {
      id: 'claude-sonnet',
      displayName: 'Sonnet',
      continuationFamily: 'claude-code',
    },
  ];
  const task = createAiTask({ id: 'chat', availableModels: catalogue })!;
  expect(availableAiTaskModels(task, catalogue)).toHaveLength(3);
  const saved = {
    ...task,
    messages: [
      {
        id: 'message',
        turnId: 'turn',
        role: 'user' as const,
        content: 'Hello',
      },
    ],
  };
  expect(
    availableAiTaskModels(saved, catalogue).map((model) => model.id),
  ).toEqual(['gpt-5.6-luna', 'gpt-5.6-sol']);
  expect(selectAiTaskModel(saved, 'claude-sonnet', catalogue)).toBe(saved);
  expect(selectAiTaskModel(saved, 'gpt-5.6-sol', catalogue).selectedModel).toBe(
    'gpt-5.6-sol',
  );
});

it('does not pass a saved thread to another provider when its model or family is missing', () => {
  const task: AiTask = {
    id: 'saved',
    title: 'Saved',
    selectedModel: 'gpt-5.6-luna',
    messages: [
      { id: 'message', turnId: 'turn', role: 'user', content: 'Hello' },
    ],
  };
  expect(availableAiTaskModels(task, models)).toEqual([]);
  const unknown = { id: task.selectedModel, displayName: 'Luna' };
  expect(availableAiTaskModels(task, [...models, unknown])).toEqual([unknown]);
  expect(selectAiTaskModel(task, 'claude-sonnet', models)).toBe(task);
});
