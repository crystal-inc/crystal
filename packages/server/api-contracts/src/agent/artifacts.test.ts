import { describe, expect, it } from 'vitest';
import { AgentArtifactSchema } from './artifacts';
import { AgentChatComponentSchema } from './chat-components';

describe('chat component artifacts', () => {
  it.each([
    { type: 'connect-project', directory: '/Users/me/project' },
    { type: 'open-browser', url: 'http://localhost:5173/preview' },
    { type: 'open-code-mode' },
    { type: 'open-code-mode', projectId: 'admin' },
    {
      type: 'open-code-mode',
      projectId: 'admin',
      previewAttemptId: 'ready-attempt',
    },
    { type: 'open-design-mode' },
  ])('accepts the typed $type card', (action) => {
    const artifact = {
      kind: 'ui',
      component: 'action-card',
      id: 'ui:1',
      title: 'Open',
      description: 'Preview this result',
      action,
      references: [],
    };
    expect(AgentArtifactSchema.parse(artifact)).toEqual(artifact);
    expect(
      AgentChatComponentSchema.parse({
        component: 'action-card',
        title: 'Open',
        action,
      }),
    ).toEqual({
      component: 'action-card',
      title: 'Open',
      action,
    });
  });

  it.each([
    { type: 'run-script', script: 'alert(1)' },
    { type: 'open-browser', url: 'javascript:alert(1)' },
    { type: 'open-browser', url: 'data:text/html,hello' },
    { type: 'open-browser', url: 'file:///tmp/index.html' },
    { type: 'open-focus', pageId: '', nodeId: 'frame-1' },
    { type: 'connect-project' },
    { type: 'connect-repository', owner: 'acme', name: 'website' },
    { type: 'connect-project', repositoryUrl: 'https://github.com/acme/..' },
    {
      type: 'connect-project',
      repositoryUrl: 'https://github.com.example.com/acme/website',
    },
    {
      type: 'connect-project',
      directory: '/tmp/project',
      repositoryUrl: 'https://github.com/acme/website',
    },
    { type: 'open-code-mode', directory: '/tmp/project' },
    { type: 'open-code-mode', projectId: 'admin', previewAttemptId: '' },
    { type: 'open-design-mode', directory: '/tmp/project' },
    {
      type: 'connect-project',
      directory: '/tmp/project',
      execute: 'npm install',
    },
  ])('rejects unsafe or unknown action %#', (action) => {
    expect(
      AgentChatComponentSchema.safeParse({
        component: 'action-card',
        title: 'Open',
        action,
      }).success,
    ).toBe(false);
  });

  it('requires a registered component and rejects the old action wire format', () => {
    const action = {
      type: 'open-browser',
      url: 'http://localhost:5173/preview',
    };
    for (const component of [undefined, 'html', 'form']) {
      expect(
        AgentChatComponentSchema.safeParse({ component, title: 'Open', action })
          .success,
      ).toBe(false);
    }
    expect(
      AgentArtifactSchema.safeParse({
        kind: 'action',
        id: 'ui:1',
        title: 'Open',
        action,
        references: [],
      }).success,
    ).toBe(false);
  });

  it('validates persisted UI fields with the component schema', () => {
    const artifact = {
      kind: 'ui',
      id: 'ui:1',
      references: [],
      component: 'action-card',
      title: '  Open  ',
      action: { type: 'open-focus', pageId: 'page-1', nodeId: 'frame-1' },
    };
    expect(AgentArtifactSchema.parse(artifact)).toEqual({
      ...artifact,
      title: 'Open',
    });
    for (const invalid of [
      { ...artifact, html: '<button>Run</button>' },
      { ...artifact, component: 'html' },
      { ...artifact, action: { ...artifact.action, execute: 'run' } },
    ]) {
      expect(AgentArtifactSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('replays an older project card without admitting new cards without a target', () => {
    const component = {
      component: 'action-card',
      title: 'Connect project',
      action: { type: 'connect-project' },
    };
    const artifact = { ...component, kind: 'ui', id: 'ui:old', references: [] };
    expect(AgentArtifactSchema.parse(artifact)).toEqual(artifact);
    expect(AgentChatComponentSchema.safeParse(component).success).toBe(false);
  });

  it('replays a saved URL card while requiring a directory for new cards', () => {
    const component = {
      component: 'action-card',
      title: 'Connect repository',
      action: {
        type: 'connect-project',
        repositoryUrl: 'https://github.com/acme/website',
      },
    };
    const artifact = {
      ...component,
      kind: 'ui',
      id: 'ui:repository',
      references: [],
    };
    expect(AgentArtifactSchema.parse(artifact)).toEqual(artifact);
    expect(AgentChatComponentSchema.safeParse(component).success).toBe(false);
  });

  it('replays a repository card from the previous wire format', () => {
    const artifact = {
      kind: 'ui',
      id: 'ui:old-repository',
      references: [],
      component: 'action-card',
      title: 'Connect repository',
      action: { type: 'connect-repository', owner: 'acme', name: 'website' },
    };
    expect(AgentArtifactSchema.parse(artifact)).toEqual({
      ...artifact,
      action: {
        type: 'connect-project',
        repositoryUrl: 'https://github.com/acme/website',
      },
    });
  });

  it('rejects executable markup and bounds display fields', () => {
    const action = {
      type: 'open-browser',
      url: 'http://localhost:5173/preview',
    };
    expect(
      AgentChatComponentSchema.safeParse({
        component: 'action-card',
        title: 'Open',
        action,
        html: '<button onclick="x()">Go</button>',
      }).success,
    ).toBe(false);
    for (const title of ['', '  ', 'a'.repeat(201)]) {
      expect(
        AgentChatComponentSchema.safeParse({
          component: 'action-card',
          title,
          action,
        }).success,
      ).toBe(false);
    }
  });
});
