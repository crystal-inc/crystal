import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import { InstanceMenuProvider } from '../context/InstanceMenuContext';

/**
 * Root of the instance menu compound. Sets up the underlying `<ContextMenu>`
 * and the provider that derives the overrides / actions from the instances this
 * menu was handed. Consumers compose `Trigger`, `Content`, and items as
 * children.
 */
export function Root({
  targets,
  children,
}: {
  targets: readonly SceneTarget[];
  children: ReactNode;
}) {
  return (
    <ContextMenu>
      <InstanceMenuProvider targets={targets}>{children}</InstanceMenuProvider>
    </ContextMenu>
  );
}
