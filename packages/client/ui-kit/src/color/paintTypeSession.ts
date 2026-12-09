import {
  BLACK,
  WHITE,
  createColorStop,
  isProgramPaint,
  type GradientPaint,
  type ImagePaint,
  type Paint,
  type RGBA,
  type SolidPaint,
} from '@repo/paint';
import type { EditablePaintType } from './types';

export interface PaintTypeSession {
  readonly lastSolid: SolidPaint | null;
  readonly lastGradient: GradientPaint | null;
  readonly lastImage: ImagePaint | null;
}

export function createPaintTypeSession(initial: Paint): PaintTypeSession {
  return rememberPaint(
    { lastSolid: null, lastGradient: null, lastImage: null },
    initial,
  );
}

export function rememberPaint(
  session: PaintTypeSession,
  paint: Paint,
): PaintTypeSession {
  if (paint.type === 'solid') return { ...session, lastSolid: paint };
  if (paint.type === 'image') return { ...session, lastImage: paint };
  // A program paint is never a picker choice, so it is not remembered.
  if (isProgramPaint(paint)) return session;
  return { ...session, lastGradient: paint };
}

function representativeColor(paint: Paint, selectedStopId?: string): RGBA {
  if (paint.type === 'solid') return paint.color;
  if (paint.type === 'image' || paint.type === 'program') return { ...WHITE };

  return (
    paint.stops.find((stop) => stop.id === selectedStopId)?.color ??
    paint.stops[0]?.color ?? { ...WHITE }
  );
}

function toGradient(
  paint: Paint,
  type: Exclude<EditablePaintType, 'solid'>,
): GradientPaint {
  if (paint.type === type) return paint;

  const fromGradient =
    paint.type !== 'solid' &&
    paint.type !== 'image' &&
    paint.type !== 'program';
  const stops = fromGradient
    ? paint.stops
    : [
        createColorStop({
          id: 'color-picker-default-start',
          position: 0,
          color: representativeColor(paint),
        }),
        createColorStop({
          id: 'color-picker-default-end',
          position: 1,
          color: { ...BLACK },
        }),
      ];
  const angle = fromGradient && 'angle' in paint ? paint.angle : 0;
  const center =
    fromGradient && 'center' in paint ? paint.center : { x: 0.5, y: 0.5 };
  const radius =
    fromGradient && 'radius' in paint ? paint.radius : { x: 0.5, y: 0.5 };
  const transform =
    paint.type === 'radial-gradient' || paint.type === 'diamond-gradient'
      ? paint.transform
      : undefined;

  switch (type) {
    case 'linear-gradient':
      return { type, stops, angle };
    case 'radial-gradient':
      return {
        type,
        stops,
        center,
        radius,
        ...(transform && { transform }),
      };
    case 'angular-gradient':
      return { type, stops, center, angle };
    case 'diamond-gradient':
      return {
        type,
        stops,
        center,
        radius,
        ...(transform && { transform }),
      };
  }
}

export function transitionPaintType(args: {
  session: PaintTypeSession;
  current: Paint;
  nextType: EditablePaintType;
  selectedStopId?: string;
}): { paint: Paint; session: PaintTypeSession } {
  const session = rememberPaint(args.session, args.current);

  if (args.current.type === args.nextType) {
    return { paint: args.current, session };
  }

  if (args.nextType === 'solid') {
    const paint: SolidPaint = session.lastSolid ?? {
      type: 'solid',
      color: representativeColor(args.current, args.selectedStopId),
    };
    return { paint, session: rememberPaint(session, paint) };
  }

  const source = session.lastGradient ?? args.current;
  const paint = toGradient(source, args.nextType);
  return { paint, session: rememberPaint(session, paint) };
}
