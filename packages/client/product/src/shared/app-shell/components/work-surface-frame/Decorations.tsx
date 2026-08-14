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
            backgroundColor: 'var(--app-shell-bg)',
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
          backgroundColor: 'var(--app-shell-bg)',
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='gutter-bottom'
        style={{
          ...decorationStyle,
          right: 0,
          bottom: 0,
          left: 0,
          height: WORK_SURFACE_GUTTER,
          backgroundColor: 'var(--app-shell-bg)',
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
          right: WORK_SURFACE_GUTTER,
          bottom: WORK_SURFACE_GUTTER,
          backgroundImage: inverseCornerGradient('top left'),
        }}
      />
    </>
  );
}
