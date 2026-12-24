import { WORK_SURFACE_GUTTER } from '../../metrics';
import {
  cornerMaskStyle,
  decorationStyle,
  inverseCornerGradient,
} from './styles';

interface WorkSurfaceDecorationsProps {
  leftInset: number;
  topInset: number;
}

const SHELL_COLOR = 'var(--app-shell-bg)';

/**
 * The shell painted over the full-window canvas around the frame: the gutters
 * at its sides and below it, and what its rounded corners leave of them.
 */
export function WorkSurfaceDecorations({
  leftInset,
  topInset,
}: WorkSurfaceDecorationsProps) {
  return (
    <>
      {leftInset > 0 ? (
        <div
          aria-hidden='true'
          data-work-surface-decoration='gutter-left'
          style={{
            ...decorationStyle,
            top: 0,
            bottom: 0,
            left: 0,
            width: leftInset,
            backgroundColor: SHELL_COLOR,
          }}
        />
      ) : null}
      <div
        aria-hidden='true'
        data-work-surface-decoration='gutter-right'
        style={{
          ...decorationStyle,
          top: 0,
          right: 0,
          bottom: 0,
          width: WORK_SURFACE_GUTTER,
          backgroundColor: SHELL_COLOR,
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='gutter-bottom'
        style={{
          ...decorationStyle,
          left: 0,
          right: 0,
          bottom: 0,
          height: WORK_SURFACE_GUTTER,
          backgroundColor: SHELL_COLOR,
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-top-left'
        style={{
          ...cornerMaskStyle,
          top: topInset,
          left: leftInset,
          backgroundImage: inverseCornerGradient('bottom right'),
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-top-right'
        style={{
          ...cornerMaskStyle,
          top: topInset,
          right: WORK_SURFACE_GUTTER,
          backgroundImage: inverseCornerGradient('bottom left'),
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-bottom-left'
        style={{
          ...cornerMaskStyle,
          bottom: WORK_SURFACE_GUTTER,
          left: leftInset,
          backgroundImage: inverseCornerGradient('top right'),
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-bottom-right'
        style={{
          ...cornerMaskStyle,
          bottom: WORK_SURFACE_GUTTER,
          right: WORK_SURFACE_GUTTER,
          backgroundImage: inverseCornerGradient('top left'),
        }}
      />
    </>
  );
}
