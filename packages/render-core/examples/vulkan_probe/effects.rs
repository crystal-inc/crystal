//! Shared offscreen fixtures. Every sample starts from a complete replacement
//! so the adapter is the only host-specific part of the measurement.
use super::{apply, readback, save, RenderHost, HEIGHT, WIDTH};
use render_core::{
    delta::generated_layout_v2::{
        BLEND_NORMAL, EFFECT_BACKGROUND_BLUR, EFFECT_BLUR, EFFECT_DROP_SHADOW, KIND_RECT,
        SECTION_BIT_EFFECTS, SECTION_BIT_FILLS, SECTION_BIT_STROKES,
    },
    testing::delta::{
        delta, effects_section_one_shadow, solid_fills, strokes_section_one_solid, upsert_record,
        CoreSpec,
    },
};

#[derive(Clone, Copy)]
struct Scene {
    effect: u8,
    radius: f32,
    stroke: bool,
    rotation: f32,
    zoom: f32,
}

const fn blur(radius: f32) -> Scene {
    Scene {
        effect: EFFECT_BLUR,
        radius,
        stroke: true,
        rotation: 0.,
        zoom: 1.,
    }
}

const BASE: Scene = Scene {
    effect: 0,
    ..blur(0.)
};
const ONE: Scene = blur(32.);
const GRID: Scene = blur(14.);
const BIG: Scene = Scene {
    zoom: 10.,
    ..blur(100.)
};

// Raw 1× node byte counts from the original 13-scene study. Check these
// independently of the 512×384 viewport, including the 10× close-up.
const CASES: [(&str, Scene, usize); 13] = [
    ("base", BASE, 87_376),
    (
        "single",
        Scene {
            stroke: false,
            ..blur(20.)
        },
        173_536,
    ),
    ("r4", blur(4.), 102_304),
    ("r8", blur(8.), 118_384),
    ("r14", GRID, 144_664),
    ("r32", ONE, 239_056),
    ("r64", blur(64.), 464_464),
    ("r128", blur(128.), 1_136_464),
    (
        "rotate",
        Scene {
            rotation: 0.31,
            ..blur(24.)
        },
        196_980,
    ),
    (
        "shadow",
        Scene {
            effect: EFFECT_DROP_SHADOW,
            ..blur(24.)
        },
        239_056,
    ),
    (
        "backdrop",
        Scene {
            effect: EFFECT_BACKGROUND_BLUR,
            stroke: false,
            ..blur(22.)
        },
        87_376,
    ),
    ("hi", BIG, 802_584),
    (
        "zoom",
        Scene {
            zoom: 1.375,
            ..blur(24.)
        },
        194_224,
    ),
];

impl Scene {
    fn record(self, id: u32, [x, y, w, h]: [f32; 4], color: u32) -> Vec<u8> {
        let mut sections = solid_fills(color);
        let mut mask = SECTION_BIT_FILLS;
        if self.stroke {
            mask |= SECTION_BIT_STROKES;
            sections.extend(strokes_section_one_solid(7., 0.9, 0x243785ff));
        }
        if self.effect != 0 {
            mask |= SECTION_BIT_EFFECTS;
            let mut effect =
                effects_section_one_shadow(0x230546ba, 9., 12., self.radius, 0., BLEND_NORMAL);
            // The common effects header starts with a u16 count followed by kind.
            effect[2] = self.effect;
            sections.extend(effect);
        }
        let mut core = CoreSpec::boxed(id, 0, KIND_RECT, x, y, w, h, mask);
        core.corner_radius = [13.; 4];
        core.rotation = self.rotation;
        upsert_record(&core, &sections)
    }

    fn update(self, grid: bool, color: u32) -> Vec<u8> {
        let mut records = Vec::new();
        if grid {
            for n in 0..36 {
                let x = 19.5 + (n % 6) as f32 * 80.;
                let y = 12.25 + (n / 6) as f32 * 61.;
                records.push(self.record(n + 1, [x, y, 57., 43.], color));
            }
        } else {
            let color = if self.effect == EFFECT_BACKGROUND_BLUR {
                let behind = Scene {
                    stroke: false,
                    ..BASE
                };
                records.push(behind.record(2, [106., 127., 140., 95.], 0x0646f2ff));
                0xfd752244
            } else {
                color
            };
            let (x, y) = if self.zoom == BIG.zoom {
                (14., 10.)
            } else {
                (146.25, 113.5)
            };
            records.push(self.record(1, [x, y, 171., 126.], color));
        }
        delta(true, &records)
    }

    fn viewport(self, host: &RenderHost, name: &str) -> Result<(), String> {
        host.set_viewport(0., 0., self.zoom, WIDTH as f32, HEIGHT as f32, 1.)
            .map_err(|e| format!("{name} viewport: {e:?}"))
    }
}

fn parity(host: &RenderHost) -> Result<(), String> {
    for (case, scene, expected_bytes) in CASES {
        let name = format!("effect-{case}");
        scene.viewport(host, &name)?;
        apply(host, &name, scene.update(false, 0xf44728ff))?;
        let raw = host
            .export_node(1, 1., 2, 100, false)
            .map_err(|e| format!("{name} export: {e:?}"))?;
        if raw.len() != expected_bytes || !raw.chunks_exact(4).any(|p| p[3] != 0) {
            return Err(format!(
                "{name}: empty or incomplete export, got {} bytes, expected {expected_bytes}",
                raw.len()
            ));
        }
        save(&format!("{name}.raw"), &raw)?;
        println!("{name} raw_export_bytes={}", raw.len());
    }
    Ok(())
}

fn timing(host: &RenderHost) -> Result<(), String> {
    let mut csv = String::from("case,iteration,radius,zoom,objects,phase,frames,to_readback_ms\n");
    let sweep = [60., 68.26667, 70., 75., 85., 100., 115.];
    for (case, base) in [("sweep", BIG), ("one", ONE), ("grid", GRID), ("big", BIG)] {
        base.viewport(host, case)?;
        let is_sweep = case == "sweep";
        let repeated = [base.radius; 24];
        let radii = if is_sweep { &sweep[..] } else { &repeated[..] };
        for (i, &radius) in radii.iter().enumerate() {
            let scene = Scene { radius, ..base };
            let phase = if is_sweep {
                "sweep"
            } else if i < 4 {
                "warmup"
            } else {
                "sample"
            };
            let color = if is_sweep || i % 2 == 0 {
                0xf44728ff
            } else {
                0x1944dcff
            };
            let name = format!("timing-{case}-{i}");
            let grid = case == "grid";
            let result = readback(host, &name, scene.update(grid, color))?;
            let row = format!(
                "{case},{i},{},{},{},{phase},{},{:.4}",
                scene.radius,
                scene.zoom,
                if grid { 36 } else { 1 },
                result.frames,
                result.elapsed_ms
            );
            println!("timing {row}");
            csv.push_str(&row);
            csv.push('\n');
            if is_sweep || i == 22 {
                save(&format!("{name}.rgba"), &result.pixels)?;
            }
        }
    }
    save("timing.csv", csv.as_bytes())
}

pub(super) fn run(host: &RenderHost) -> Result<(), String> {
    let enabled = |name| std::env::var(name).is_ok_and(|value| value == "1");
    let effects = enabled("CRYSTAL_PROBE_EFFECTS");
    let timings = enabled("CRYSTAL_PROBE_TIMING");
    if effects || timings {
        host.set_fast_mode(false)
            .map_err(|e| format!("fast mode: {e:?}"))?;
    }
    if effects {
        parity(host)?;
    }
    if timings {
        timing(host)?;
    }
    Ok(())
}
