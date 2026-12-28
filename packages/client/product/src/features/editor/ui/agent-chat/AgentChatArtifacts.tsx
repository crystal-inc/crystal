import { useMemo, type ReactNode } from 'react';
import type { AgentArtifactResolver } from '@/features/agent/domain/agentArtifacts';
import { MarkdownContent } from '@/shared/markdown/MarkdownContent';
import type { MarkdownReveal } from '@/shared/markdown/messageReveal';

// The Markdown pipeline skips raw HTML. Both inline and reference-style
// images require a literal '!'. Keep the same image-aware Markdown pipeline
// for restored prose. Live replies keep their reveal animation on every update.
const noImage = () => null;

/** Artifact presentation is selected here; Markdown never loads native paths or remote URLs. */
export function AgentChatMessage({
  content,
  streaming,
  reveal,
  restored,
  resolveArtifact,
  artifactSeq = 0,
  renderImage,
  renderFile,
  fileDeviceId,
}: Readonly<{
  content: string;
  streaming: boolean;
  reveal?: MarkdownReveal;
  restored?: boolean;
  resolveArtifact: AgentArtifactResolver;
  artifactSeq?: number;
  fileDeviceId?: string;
  renderFile?(
    reference: Readonly<{ path: string; deviceId?: string }>,
    alt?: string,
  ): ReactNode;
  renderImage(assetRef: string, alt?: string): ReactNode;
}>) {
  const renderArtifact = useMemo(() => {
    return function renderArtifact(reference: string, alt: string): ReactNode {
      const artifact = resolveArtifact(reference, artifactSeq);
      if (!artifact) {
        if (renderFile && fileDeviceId && reference.startsWith('/'))
          return renderFile({ path: reference, deviceId: fileDeviceId }, alt);
        return <span>{alt}</span>;
      }
      switch (artifact.kind) {
        case 'ui':
          return null; // The turn owns action cards below its reply.
        case 'file':
          return renderFile?.(artifact.file, alt) ?? null;
        case 'image':
          return renderImage(artifact.assetRef, alt);
      }
    };
  }, [resolveArtifact, artifactSeq, renderImage, renderFile, fileDeviceId]);
  return (
    <MarkdownContent
      content={content}
      streaming={streaming}
      reveal={reveal}
      renderArtifact={
        restored && !streaming && !content.includes('!')
          ? noImage
          : renderArtifact
      }
    />
  );
}
