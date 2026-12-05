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
  it('renders only selected or resolvable images out of twenty observed results', () => {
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

    view.rerender(
      <AgentChatMessage
        content='![Native](/tmp/preview-2.png) ![Unknown](/tmp/secret.png) ![Remote](https://example.com/x.png)'
        streaming={false}
        resolveArtifact={resolveArtifact}
        artifactSeq={20}
        renderImage={renderImage}
      />,
    );
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.queryByRole('img', { name: 'Final' })).toBeNull();
    expect(
      screen.getByRole('img', { name: 'Native' }).getAttribute('src'),
    ).toBe(`data:image/png;base64,${artifacts[2]!.assetRef}`);
    expect(screen.getByText(/Unknown/)).toBeTruthy();
    expect(screen.getByText(/Remote/)).toBeTruthy();
  });
});

it('shows direct native files from their original device while keeping registered action cards out of prose', () => {
  const card: AgentArtifact = {
    kind: 'ui',
    component: 'action-card',
    id: 'action:connect',
    title: 'Use this project',
    description: 'Existing local source',
    action: { type: 'connect-project', directory: '/projects/studio' },
    references: [],
  };
  const renderFile = vi.fn((file: { path: string; deviceId?: string }) => (
    <span>{file.path}</span>
  ));
  render(
    <AgentChatMessage
      content={
        '![Video](/workspace/movie.mp4)\n\n![Connect](artifact:action:connect)'
      }
      streaming={false}
      artifactSeq={1}
      resolveArtifact={createAgentArtifactResolver([
        { seq: 1, artifact: card },
      ])}
      renderImage={() => null}
      renderFile={renderFile}
      fileDeviceId='original-mac'
    />,
  );
  expect(renderFile).toHaveBeenCalledWith(
    { path: '/workspace/movie.mp4', deviceId: 'original-mac' },
    'Video',
  );
  expect(screen.getByText('/workspace/movie.mp4')).toBeTruthy();
  expect(screen.queryByText('Use this project')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
