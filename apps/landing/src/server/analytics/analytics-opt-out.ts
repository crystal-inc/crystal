export function analyticsOptOut(request: Request): boolean {
  return (
    request.headers.get('dnt') === '1' || request.headers.get('sec-gpc') === '1'
  );
}
