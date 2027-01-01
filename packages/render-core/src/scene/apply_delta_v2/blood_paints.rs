use super::blood_sections::{parse_path, read_record, WireImage};
use super::error::DeltaError;
use super::reader::Cursor;
use crate::delta::generated_layout_v2::{
    PAINT_ANGULAR, PAINT_DIAMOND, PAINT_IMAGE, PAINT_LINEAR, PAINT_PROGRAM, PAINT_RADIAL,
    PAINT_SOLID,
};
use crate::scene::paint_data::{
    BlendMode, Effect, EffectKind, Fill, GradientStop, Paint, ProgramUse, Stroke, StrokeCap,
    StrokePosition,
};

#[derive(Default)]
#[repr(C)]
struct WireProgram {
    wire_id: u32,
    count: u16,
}

#[derive(Default)]
#[repr(C)]
struct WirePaint {
    byte_len: u32,
    rgba: u32,
    stop_count: u16,
    kind: u8,
    has_transform: bool,
    geometry: [f32; 4],
    transform: [f32; 6],
    image: WireImage,
    program: WireProgram,
}

#[derive(Default)]
#[repr(C)]
struct WireFill {
    opacity: f32,
    blend: u8,
    visible: bool,
}

#[derive(Default)]
#[repr(C)]
struct WireStroke {
    opacity: f32,
    width: f32,
    phase: f32,
    dash_count: u16,
    blend: u8,
    position: u8,
    cap: u8,
    visible: bool,
    per_side: bool,
}

#[derive(Default)]
#[repr(C)]
struct WireEffect {
    rgba: u32,
    dx: f32,
    dy: f32,
    radius: f32,
    spread: f32,
    program: WireProgram,
    kind: u8,
    blend: u8,
    visible: bool,
    has_program: bool,
}

#[derive(Clone, Copy, Default)]
#[repr(C)]
struct WireStop {
    position: f32,
    rgba: u32,
}

unsafe extern "C" {
    fn crystal_scene_paint_record(bytes: *const u8, len: usize, out: *mut WirePaint) -> u32;
    fn crystal_scene_fill_record(bytes: *const u8, len: usize, out: *mut WireFill) -> u32;
    fn crystal_scene_stroke_record(bytes: *const u8, len: usize, out: *mut WireStroke) -> u32;
    fn crystal_scene_effect_record(bytes: *const u8, len: usize, out: *mut WireEffect) -> u32;
    fn crystal_scene_gradient_stops(bytes: *const u8, len: usize, out: *mut WireStop, count: usize);
    fn crystal_scene_float_values(bytes: *const u8, len: usize, out: *mut f32, count: usize);
}

fn float_values(bytes: &[u8], count: u16) -> Vec<f32> {
    let mut values = vec![0.0; count as usize];
    // SAFETY: the decoder validated the complete float list. The initialized
    // output is disjoint from the borrowed input.
    crate::blood::checked(|| unsafe {
        crystal_scene_float_values(
            bytes.as_ptr(),
            bytes.len(),
            values.as_mut_ptr(),
            values.len(),
        )
    });
    values
}

fn gradient_stops(bytes: &[u8], count: u16) -> Vec<GradientStop> {
    let mut stops = vec![WireStop::default(); count as usize];
    // SAFETY: the decoder validated the complete stops. The initialized output
    // is disjoint from the borrowed input.
    crate::blood::checked(|| unsafe {
        crystal_scene_gradient_stops(bytes.as_ptr(), bytes.len(), stops.as_mut_ptr(), stops.len())
    });
    stops
        .into_iter()
        .map(|stop| GradientStop {
            position: stop.position,
            rgba: stop.rgba,
        })
        .collect()
}

fn parse_paint(c: &mut Cursor) -> Result<Paint, DeltaError> {
    let wire = read_record(c, crystal_scene_paint_record)?;
    let bytes = c.take(wire.byte_len as usize)?;
    match wire.kind {
        PAINT_SOLID => return Ok(Paint::Solid { rgba: wire.rgba }),
        PAINT_IMAGE => {
            return Ok(Paint::Image {
                image: wire.image.into(),
            })
        }
        PAINT_PROGRAM => {
            return Ok(Paint::Program {
                wire_id: wire.program.wire_id,
                knobs: float_values(&bytes[9..], wire.program.count),
            })
        }
        _ => {}
    }
    let stops = gradient_stops(&bytes[3..], wire.stop_count);
    let transform = wire.has_transform.then_some(wire.transform);
    let [a, b, d, e] = wire.geometry;
    let center = (a, b);
    let radius = (d, e);
    Ok(match wire.kind {
        PAINT_LINEAR => Paint::Linear {
            stops,
            angle: a,
            transform,
        },
        PAINT_RADIAL => Paint::Radial {
            stops,
            center,
            radius,
            transform,
        },
        PAINT_ANGULAR => Paint::Angular {
            stops,
            center,
            angle: d,
            transform,
        },
        PAINT_DIAMOND => Paint::Diamond {
            stops,
            center,
            radius,
            transform,
        },
        kind => unreachable!("validated paint kind {kind}"),
    })
}

pub(super) fn parse_fills(c: &mut Cursor) -> Result<Vec<Fill>, DeltaError> {
    let count = c.u16()? as usize;
    let mut fills = Vec::with_capacity(count.min(c.remaining() / 8));
    for _ in 0..count {
        let wire = read_record(c, crystal_scene_fill_record)?;
        c.skip(8)?;
        fills.push(Fill {
            visible: wire.visible,
            blend_mode: BlendMode::from_byte(wire.blend).expect("validated fill blend mode"),
            opacity: wire.opacity,
            paint: parse_paint(c)?,
        });
    }
    Ok(fills)
}

pub(super) fn parse_strokes(c: &mut Cursor) -> Result<Vec<Stroke>, DeltaError> {
    let count = c.u16()? as usize;
    let mut strokes = Vec::with_capacity(count.min(c.remaining() / 20));
    for _ in 0..count {
        let wire = read_record(c, crystal_scene_stroke_record)?;
        c.skip(20)?;
        let dash = float_values(c.take(wire.dash_count as usize * 4)?, wire.dash_count);
        let paint = parse_paint(c)?;
        let border_contour = wire.per_side.then(|| parse_path(c)).transpose()?;
        strokes.push(Stroke {
            visible: wire.visible,
            blend_mode: BlendMode::from_byte(wire.blend).expect("validated stroke blend mode"),
            position: StrokePosition::from_byte(wire.position).expect("validated stroke position"),
            cap: StrokeCap::from_byte(wire.cap).expect("validated stroke cap"),
            opacity: wire.opacity,
            width: wire.width,
            dash,
            dash_phase: wire.phase,
            paint,
            border_contour,
        });
    }
    Ok(strokes)
}

pub(super) fn parse_effects(c: &mut Cursor) -> Result<Vec<Effect>, DeltaError> {
    let count = c.u16()? as usize;
    let mut effects = Vec::with_capacity(count.min(c.remaining() / 24));
    for _ in 0..count {
        let wire = read_record(c, crystal_scene_effect_record)?;
        c.skip(24)?;
        let program = if wire.has_program {
            c.skip(8)?;
            let bytes = c.take(wire.program.count as usize * 4)?;
            Some(ProgramUse {
                wire_id: wire.program.wire_id,
                knobs: float_values(bytes, wire.program.count).into_boxed_slice(),
                bleed: 0.0,
            })
        } else {
            None
        };
        effects.push(Effect {
            kind: EffectKind::from_byte(wire.kind).expect("validated effect kind"),
            visible: wire.visible,
            blend_mode: BlendMode::from_byte(wire.blend).expect("validated effect blend mode"),
            rgba: wire.rgba,
            offset: (wire.dx, wire.dy),
            radius: wire.radius,
            spread: wire.spread,
            program,
        });
    }
    Ok(effects)
}
