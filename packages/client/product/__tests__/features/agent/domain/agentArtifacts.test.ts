import { describe, expect, it } from 'vitest';
import type { CurrentAgentArtifact as AgentArtifact } from '@/features/agent/domain/agentArtifacts';
import {
  createAgentArtifactResolver,
  resolveInspectionImages,
} from '@/features/agent/domain/agentArtifacts';

const image: AgentArtifact = {
  id: `sha256:${'a'.repeat(64)}`,
  kind: 'image',
  assetRef: `sha256:${'a'.repeat(64)}`,
  references: ['/tmp/preview one.png'],
};

describe('agent artifact references', () => {
  it('resolves an action reference without treating it as an inspection image', () => {
    const card: AgentArtifact = {
      kind: 'ui',
      component: 'action-card',
      id: 'action:1',
      title: 'Preview',
      action: { type: 'open-browser', url: 'http://localhost:5173' },
      references: [],
    };
    const resolve = createAgentArtifactResolver([
      { seq: 1, artifact: image },
      { seq: 2, artifact: card },
    ]);
    expect(resolve('artifact:action:1', 1)).toBeUndefined();
    expect(resolve('artifact:action:1', 2)).toBe(card);
    expect(
      resolveInspectionImages(
        ['artifact:action:1', `artifact:${image.id}`],
        resolve,
      ),
    ).toEqual([{ kind: 'image', assetRef: image.assetRef }]);
  });

  it('resolves only registered IDs and exact observed native paths', () => {
    const resolve = createAgentArtifactResolver([{ seq: 1, artifact: image }]);
    expect(resolve(`artifact:${image.id}`)).toBe(image);
    expect(resolve('/tmp/preview%20one.png')).toBe(image);
    expect(resolve('/tmp/preview one.png')).toBe(image);
    for (const reference of [
      'https://example.com/image.png',
      'data:image/png;base64,abc',
      '/tmp/other.png',
      `artifact:sha256:${'b'.repeat(64)}`,
      'javascript:alert(1)',
      '%ZZ',
    ]) {
      expect(resolve(reference)).toBeUndefined();
    }
  });

  it('reserves canonical result IDs and does not expose future observations to earlier messages', () => {
    const other: AgentArtifact = {
      ...image,
      id: 'other',
      references: [`artifact:${image.id}`],
    };
    const resolve = createAgentArtifactResolver([
      { seq: 1, artifact: image },
      { seq: 2, artifact: other },
    ]);
    expect(resolve(`artifact:${image.id}`)).toBe(image);
    expect(resolve('/tmp/preview one.png', 0)).toBeUndefined();
  });

  it('keeps immutable references while a native path points to its newest observed snapshot', () => {
    const newer: AgentArtifact = {
      ...image,
      id: `sha256:${'b'.repeat(64)}`,
      assetRef: `sha256:${'b'.repeat(64)}`,
    };
    const resolve = createAgentArtifactResolver([
      { seq: 1, artifact: image },
      { seq: 2, artifact: newer },
    ]);
    expect(resolve(`artifact:${image.id}`)).toBe(image);
    expect(resolve('/tmp/preview one.png')).toBe(newer);
    expect(resolve('/tmp/preview one.png', 1)).toBe(image);
    expect(resolve(`artifact:${newer.id}`, 1)).toBeUndefined();
  });
});
