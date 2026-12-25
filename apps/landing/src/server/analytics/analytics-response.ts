/** Keep per-request analytics decisions out of shared caches. */
export function analyticsResponse(status: number) {
  return new Response(null, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}
