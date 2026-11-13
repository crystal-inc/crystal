import type { NextRequest } from 'next/server';
import { forwardInviteRequest } from '../../../../server/access-invites/forward-invite-request';

export function POST(request: NextRequest): Promise<Response> {
  return forwardInviteRequest(request, 'reserve');
}
