import type { ProductComposition } from '@repo/product/composition';
import { createLocalProductServices } from '@repo/product/createLocalProductServices';
import {
  createCurrentLocalSceneProjectionTarget,
  createEditorDocumentObserver,
  createNoEvidenceAttachmentSource,
  createPresentedCanonicalRenderer,
} from '@repo/product/design-agent';
import { nanoid } from 'nanoid';
import { createNativeDesignAgentRuntime } from './design-agent/createNativeDesignAgentRuntime';

const services = createLocalProductServices();

export const nativeProductComposition = {
  screens: {},
  services: {
    ...services,
    // Built once, at native application lifetime. `ProductApp` treats an absent
    // runtime as fail-closed, so this is the only thing that makes server-run
    // design generation available in the shell at all.
    designAgent: createNativeDesignAgentRuntime({
      session: services.auth.session,
      localScene: createCurrentLocalSceneProjectionTarget(),
      documentObserver: createEditorDocumentObserver(),
      evidence: createNoEvidenceAttachmentSource(() => `request:${nanoid()}`),
      renderer: createPresentedCanonicalRenderer(),
    }),
  },
} satisfies ProductComposition;
