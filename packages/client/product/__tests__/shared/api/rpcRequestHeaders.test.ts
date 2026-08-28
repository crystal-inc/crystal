import {
  FRONTIER_DRAFT_CAPABILITIES_HEADER,
  FRONTIER_DRAFT_SECTION_ANCHORED_PREVIEWS_CAPABILITY,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { rpcRequestHeaders } from '@/shared/api/rpcRequestHeaders';

describe('RPC request headers', () => {
  it('advertises anchored section previews only on draft generation', () => {
    expect(rpcRequestHeaders(['frontierDraft', 'generate'])).toEqual({
      [FRONTIER_DRAFT_CAPABILITIES_HEADER]:
        FRONTIER_DRAFT_SECTION_ANCHORED_PREVIEWS_CAPABILITY,
    });
    expect(rpcRequestHeaders(['capture', 'renderWebLayers'])).toEqual({});
  });
});
