import { usePageTabWorkSurfaceExtension } from './PageTabWorkSurfaceBridge';

// The titlebar paints behind the entire tab strip. Paint the connected tab's
// silhouette here too, above the workspace outline, so its lower border cannot
// cross the tab. The shared contour shadow remains above this opaque surface.
export function ConnectedPageTabSurface() {
  const { topExtension } = usePageTabWorkSurfaceExtension();
  if (!topExtension) return null;
  const { height, topRadius, shoulderRadius } = topExtension;
  const fill = 'var(--page-tab-connected-bg)';
  return (
    <span
      aria-hidden='true'
      className='pointer-events-none absolute inset-x-0 top-0 -z-10'
      style={{
        height: height + 1,
        borderRadius: `${topRadius}px ${topRadius}px 0 0`,
        background: fill,
      }}
    >
      {(['left', 'right'] as const).map((side) => (
        <span
          key={side}
          className='absolute bottom-px'
          style={{
            [side]: -shoulderRadius,
            width: shoulderRadius,
            height: shoulderRadius,
            backgroundImage: `radial-gradient(circle at top ${side}, transparent ${shoulderRadius}px, ${fill} ${shoulderRadius}px)`,
          }}
        />
      ))}
    </span>
  );
}
