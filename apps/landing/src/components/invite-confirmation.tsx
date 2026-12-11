'use client';

import { useMountEffect } from '@repo/shared/react';
import { lazy, Suspense, useState, type PointerEvent } from 'react';
import { useCopy } from '../i18n/locale-context';
import { CrystalMark } from './crystal-mark';
import styles from './invite-confirmation.module.css';

const MeshGradient = lazy(() =>
  import('@paper-design/shaders-react').then(({ MeshGradient }) => ({
    default: MeshGradient,
  })),
);
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
const pearlSpeed = 0.2;
const pearlColors = [
  '#fcf9ff',
  '#dcccff',
  '#ffcadf',
  '#ffbca9',
  '#c6cfff',
  '#f7e9fa',
];

function tilt(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType === 'touch' && event.buttons === 0) return;
  if (window.matchMedia(reducedMotionQuery).matches) return;
  const { left, top, width, height } =
    event.currentTarget.getBoundingClientRect();
  const x = Math.max(-1, Math.min(1, ((event.clientX - left) / width) * 2 - 1));
  const y = Math.max(-1, Math.min(1, ((event.clientY - top) / height) * 2 - 1));
  event.currentTarget.style.setProperty('--pointer-x', String(x));
  event.currentTarget.style.setProperty('--pointer-y', String(y));
}

function resetTilt(event: PointerEvent<HTMLDivElement>) {
  event.currentTarget.style.removeProperty('--pointer-x');
  event.currentTarget.style.removeProperty('--pointer-y');
}

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export function InviteConfirmation({ email }: { email: string }) {
  const copy = useCopy().invite;
  const [shaderSpeed, setShaderSpeed] = useState<number | null>(null);
  useMountEffect(() => {
    if (typeof WebGL2RenderingContext === 'undefined') return;
    const context = document.createElement('canvas').getContext('webgl2');
    if (!context) return;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    const motion = window.matchMedia(reducedMotionQuery);
    const syncSpeed = () => setShaderSpeed(motion.matches ? 0 : pearlSpeed);
    syncSpeed();
    motion.addEventListener('change', syncSpeed);
    return () => motion.removeEventListener('change', syncSpeed);
  });

  return (
    <div
      className={styles.stage}
      data-invite-confirmation
      onPointerMove={tilt}
      onPointerDown={(event) => {
        if (event.pointerType === 'touch') {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        tilt(event);
      }}
      onPointerLeave={resetTilt}
      onPointerCancel={resetTilt}
      onPointerUp={(event) => {
        if (event.pointerType !== 'mouse') resetTilt(event);
      }}
    >
      <div className={styles.card}>
        <div aria-hidden='true' className={styles.surface}>
          <div className={styles.art}>
            {shaderSpeed !== null && (
              <Suspense fallback={null}>
                <MeshGradient
                  colors={pearlColors}
                  distortion={0.68}
                  frame={2400}
                  grainMixer={0.08}
                  grainOverlay={0.1}
                  height='100%'
                  maxPixelCount={300_000}
                  minPixelRatio={1}
                  speed={shaderSpeed}
                  swirl={0.21}
                  width='100%'
                />
              </Suspense>
            )}
          </div>
        </div>
        <CrystalMark className={styles.mark} solid />
        <div>
          <h1
            aria-describedby='invite-confirmation-email'
            className={styles.title}
            ref={focusHeading}
            tabIndex={-1}
          >
            {copy.confirmation}
          </h1>
          <p className={styles.email} id='invite-confirmation-email' dir='auto'>
            {email}
          </p>
        </div>
      </div>
    </div>
  );
}
