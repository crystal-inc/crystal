import { describe, expect, it } from 'vitest';
import {
  createAiTask,
  selectAiTaskModel,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';

const models = [
  { id: 'claude-sonnet', displayName: 'Claude Sonnet' },
  { id: 'claude-opus', displayName: 'Claude Opus' },
];

describe('AI task model selection', () => {
  it('creates a task with the first available model and refuses creation without one', () => {
    expect(createAiTask({ id: 'task-1', availableModels: models })).toEqual({
      id: 'task-1',
      title: 'Untitled task',
      messages: [],
      selectedModel: 'claude-sonnet',
    });
    expect(createAiTask({ id: 'task-2', availableModels: [] })).toBeNull();
  });

  it('accepts only an available model before the first message', () => {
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
        {
          id: 'message-1',
          role: 'user',
          content: 'Start',
          attachments: [],
        },
      ] as const,
    };
    expect(selectAiTaskModel(started, 'claude-sonnet', models)).toBe(started);
  });
});
