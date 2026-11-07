import { createAgentArtifactResolver } from '@/features/agent/domain/agentArtifacts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentArtifact } from '@repo/api-contracts';
import { AgentChatMessage } from '@/features/editor/ui/agent-chat/AgentChatArtifacts';

afterEach(cleanup);
const artifacts: readonly Extract<AgentArtifact, { kind: 'image' }>[] =
  Array.from({ length: 20 }, (_, index) => ({
    kind: 'image',
    id: `sha256:${index.toString(16).padStart(64, '0')}`,
    assetRef: `sha256:${index.toString(16).padStart(64, '0')}`,
    references: [`/tmp/preview-${index}.png`],
  }));

const resolveArtifact = createAgentArtifactResolver(
  artifacts.map((artifact, index) => ({ artifact, seq: index + 1 })),
);

describe('agent result presentation', () => {
  it('binds a directly published native file to the device that produced the answer', () => {
    const renderFile = vi.fn((file: { path: string; deviceId?: string }) => (
      <span>{file.path}</span>
    ));
    render(
      <AgentChatMessage
        content='![Video](/workspace/movie.mp4)'
        streaming={false}
        resolveArtifact={createAgentArtifactResolver([])}
        renderImage={() => null}
        renderFile={renderFile}
        fileDeviceId='original-mac'
      />,
    );
    expect(renderFile).toHaveBeenCalledWith(
      { path: '/workspace/movie.mp4', deviceId: 'original-mac' },
      'Video',
    );
  });

  it('keeps twenty observed images out of prose and renders only the selected result', () => {
    const renderImage = vi.fn((assetRef: string, alt?: string) => (
      <img src={`data:image/png;base64,${assetRef}`} alt={alt} />
    ));
    const view = render(
      <AgentChatMessage
        content='Working on it.'
        streaming
        resolveArtifact={resolveArtifact}
        artifactSeq={20}
        renderImage={renderImage}
      />,
    );
    expect(renderImage).not.toHaveBeenCalled();
    view.rerender(
      <AgentChatMessage
        content={`Done. ![Final](artifact:${artifacts[19]!.id})`}
        streaming={false}
        resolveArtifact={resolveArtifact}
        artifactSeq={20}
        renderImage={renderImage}
      />,
    );
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(
      screen.getByRole('img', { name: 'Final' }).getAttribute('src'),
    ).toContain(artifacts[19]!.assetRef);
    expect(renderImage).toHaveBeenCalledWith(artifacts[19]!.assetRef, 'Final');
  });

  it('resolves observed native image paths while unknown references remain plain text', () => {
    const renderImage = (assetRef: string, alt?: string) => (
      <img src={`data:image/png;base64,${assetRef}`} alt={alt} />
    );
    render(
      <AgentChatMessage
        content='![Native](/tmp/preview-2.png) ![Unknown](/tmp/secret.png) ![Remote](https://example.com/x.png)'
        streaming={false}
        resolveArtifact={resolveArtifact}
        artifactSeq={20}
        renderImage={renderImage}
      />,
    );
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Native' })).toBeTruthy();
    expect(screen.getByText(/Unknown/)).toBeTruthy();
    expect(screen.getByText(/Remote/)).toBeTruthy();
  });
});

it('keeps registered action cards out of prose so the turn renders them once', () => {
  const card: AgentArtifact = {
    kind: 'ui',
    component: 'action-card',
    id: 'action:connect',
    title: 'Use this project',
    description: 'Existing local source',
    action: { type: 'connect-project', directory: '/projects/studio' },
    references: [],
  };
  render(
    <AgentChatMessage
      content='![Connect](artifact:action:connect)'
      streaming={false}
      artifactSeq={1}
      resolveArtifact={createAgentArtifactResolver([
        { seq: 1, artifact: card },
      ])}
      renderImage={() => null}
    />,
  );
  expect(screen.queryByText('Use this project')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
