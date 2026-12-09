import { describe, expect, it } from 'vitest';
import {
  WORKSPACE_REALTIME_CLOSE_CODE,
  WORKSPACE_SUBPROTOCOLS,
  workspaceSubprotocolCloseCode,
} from './protocol';

describe('workspace realtime subprotocols', () => {
  it('names one current protocol per carrier', () => {
    expect(WORKSPACE_SUBPROTOCOLS.cookie.current).toBe('crystal-workspace-v3');
    expect(WORKSPACE_SUBPROTOCOLS.bearer.current).toBe(
      'crystal-workspace-bearer-v3',
    );
  });

  it('closes a retired v1 name with the code a v1 client treats as terminal', () => {
    expect(
      workspaceSubprotocolCloseCode('cookie', 'crystal-workspace-v1'),
    ).toBe(WORKSPACE_REALTIME_CLOSE_CODE.forbidden);
    expect(
      workspaceSubprotocolCloseCode('bearer', 'crystal-workspace-bearer-v1'),
    ).toBe(WORKSPACE_REALTIME_CLOSE_CODE.forbidden);
  });

  it('never accepts another carrier’s protocol', () => {
    expect(
      workspaceSubprotocolCloseCode('cookie', 'crystal-workspace-bearer-v2'),
    ).toBeUndefined();
    expect(
      workspaceSubprotocolCloseCode('bearer', 'crystal-workspace-v2'),
    ).toBeUndefined();
    expect(
      workspaceSubprotocolCloseCode('cookie', 'crystal-workspace-v2'),
    ).toBeNull();
  });
});
