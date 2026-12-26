//! Shared Metal and Vulkan scenes. Set CRYSTAL_PROBE_OUTPUT to a directory
//! to retain the 512×384 straight RGBA readbacks, PNGs and text layout bytes.

//! CRYSTAL_PROBE_EFFECTS=1 adds matched canvas and raw node exports.
//! CRYSTAL_PROBE_TIMING=1 adds a radius sweep and timed readback samples.

mod effects;

use std::{fs, path::PathBuf, time::Instant};

const WIDTH: i32 = 512;
const HEIGHT: i32 = 384;

use render_core::{
    delta::generated_layout_v2::{
        IMAGE_FIT_FILL, KIND_IMAGE, KIND_TEXT, SECTION_BIT_IMAGE, SECTION_BIT_TEXT,
    },
    native_api::{HostConfig, RenderDrivePolicy, RenderHost, RenderSettleStatus},
    render::Viewport,
    testing::{
        delta::{delta, image_section, solid_text_section, upsert_record, CoreSpec},
        export_fixture::FONT_BYTES,
    },
};

pub fn host_config() -> HostConfig {
    HostConfig {
        viewport: Viewport {
            scale: 1.0,
            dpr: 1.0,
            surface_w: WIDTH as f32,
            surface_h: HEIGHT as f32,
            ..Viewport::default()
        },
        budget: None,
        frame_budget_ms: 16.0,
        render_drive: RenderDrivePolicy::Explicit,
    }
}

fn save(name: &str, bytes: &[u8]) -> Result<(), String> {
    let Some(dir) = std::env::var_os("CRYSTAL_PROBE_OUTPUT") else {
        return Ok(());
    };
    let dir = PathBuf::from(dir);
    fs::create_dir_all(&dir)
        .and_then(|_| fs::write(dir.join(name), bytes))
        .map_err(|e| format!("saving {name}: {e}"))
}

struct Readback {
    pixels: Vec<u8>,
    frames: u32,
    elapsed_ms: f64,
}

fn readback(host: &RenderHost, name: &str, update: Vec<u8>) -> Result<Readback, String> {
    let started = Instant::now();
    let result = host
        .apply_deltas(update)
        .map_err(|e| format!("{name}: {e:?}"))?;
    if result != 0 {
        return Err(format!("{name} rejected: {result}"));
    }
    // A single host request accepts at most 240 iterations. Keep the whole
    // settle bounded, including each exhausted slice in the reported time.
    let mut frames = 0;
    loop {
        let remaining_ms = 30_000.0 - started.elapsed().as_secs_f64() * 1000.0;
        if frames >= 2400 || remaining_ms <= 0.0 {
            return Err(format!(
                "incomplete {name} after {frames} frames ({:?})",
                started.elapsed()
            ));
        }
        let evidence = host
            .wait_until_full((2400 - frames).min(240), remaining_ms)
            .map_err(|e| format!("{name} settle: {e:?}"))?;
        frames += evidence.frames;
        if evidence.status == RenderSettleStatus::Full {
            break;
        }
        if evidence.frames == 0 {
            return Err(format!(
                "incomplete {name}: no progress after {frames} frames"
            ));
        }
    }
    let pixels = host
        .sample_pixels(0, 0, WIDTH, HEIGHT)
        .map_err(|e| format!("{name} readback: {e:?}"))?;
    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    if pixels.len() != (WIDTH * HEIGHT * 4) as usize
        || pixels.chunks_exact(4).all(|p| p == &pixels[..4])
    {
        return Err(format!("{name}: missing or uniform canvas"));
    }
    Ok(Readback {
        pixels,
        frames,
        elapsed_ms,
    })
}

fn apply(host: &RenderHost, name: &str, update: Vec<u8>) -> Result<Vec<u8>, String> {
    let Readback {
        pixels,
        frames,
        elapsed_ms,
    } = readback(host, name, update)?;
    save(&format!("{name}.rgba"), &pixels)?;
    println!(
        "{name} applied=0 frames={frames} rgba_bytes={} to_readback_ms={elapsed_ms:.4}",
        pixels.len()
    );
    Ok(pixels)
}

fn export(host: &RenderHost, id: u32, name: &str) -> Result<(), String> {
    let png = host
        .export_node(id, 1.0, 0, 100, false)
        .map_err(|e| format!("{name} export: {e:?}"))?;
    let image = skia_safe::Image::from_encoded(skia_safe::Data::new_copy(&png))
        .ok_or_else(|| format!("{name}: undecodable export"))?;
    if !png.starts_with(b"\x89PNG\r\n\x1a\n") || image.width() <= 0 || image.height() <= 0 {
        return Err(format!("{name}: invalid PNG export"));
    }
    save(&format!("{name}.png"), &png)?;
    println!(
        "{name} export={}x{} png_bytes={}",
        image.width(),
        image.height(),
        png.len()
    );
    Ok(())
}

pub fn render_scene(host: &RenderHost) -> Result<(), String> {
    host.set_background(0xffffffff, 0, 0)
        .map_err(|e| format!("background: {e:?}"))?;
    apply(
        host,
        "bulk",
        include_bytes!("../../tests/fixtures/v2-reorder-after-bulk.bulk.bin").to_vec(),
    )?;
    apply(
        host,
        "reorder",
        include_bytes!("../../tests/fixtures/v2-reorder-after-bulk.delta.bin").to_vec(),
    )?;
    export(host, 1, "reorder")?;

    // Pin all three span families to the same bundled face on each machine.
    for (id, weight, style) in [(1, 700, 0), (2, 400, 1), (3, 400, 0)] {
        host.register_font(id, id, FONT_BYTES.to_vec(), weight, style, 0)
            .map_err(|e| format!("font {id}: {e:?}"))?;
    }
    let text = apply(
        host,
        "text",
        include_bytes!("../../tests/fixtures/v2-text.bin").to_vec(),
    )?;
    let layout = host
        .text_layout_snapshot(1)
        .map_err(|e| format!("text layout: {e:?}"))?;
    if layout.is_empty()
        || !text
            .chunks_exact(4)
            .any(|p| p[0] > 200 && p[1] < 100 && p[2] < 100)
    {
        return Err("missing layout or red span in v2-text".into());
    }
    save("text.layout", &layout)?;
    export(host, 1, "text")?;

    let image = upsert_record(
        &CoreSpec::boxed(2, 0, KIND_IMAGE, 256., 128., 128., 128., SECTION_BIT_IMAGE),
        &image_section(7, IMAGE_FIT_FILL),
    );
    let edit = upsert_record(
        &CoreSpec::boxed(1, 0, KIND_TEXT, 40., 40., 240., 80., SECTION_BIT_TEXT),
        &solid_text_section("Crystal 123", 3, 24., 0x15294aff, 1),
    );
    let mut last = Vec::new();
    for (name, color, update) in [
        (
            "image",
            [24, 132, 212, 255],
            delta(false, std::slice::from_ref(&image)),
        ),
        (
            "edited",
            [224, 84, 36, 255],
            delta(false, std::slice::from_ref(&edit)),
        ),
    ] {
        host.register_asset_rgba(7, color.repeat(128 * 128), 128, 128)
            .map_err(|e| format!("{name} registration: {e:?}"))?;
        last = apply(host, name, update)?;
        let center = host
            .sample_pixels(320, 192, 1, 1)
            .map_err(|e| format!("{name} pixel: {e:?}"))?;
        if center != color {
            return Err(format!(
                "{name}: expected {color:?} at image center, got {center:?}"
            ));
        }
        let raw = host
            .export_node(2, 1.0, 2, 100, false)
            .map_err(|e| format!("{name} RGBA export: {e:?}"))?;
        if raw.len() != 128 * 128 * 4 || raw[(64 * 128 + 64) * 4..][..4] != color {
            return Err(format!(
                "{name}: raw image export did not match the registered asset"
            ));
        }
        println!("{name} center={center:?} raw_export_bytes={}", raw.len());
        export(host, 2, name)?;
    }
    let edited_layout = host
        .text_layout_snapshot(1)
        .map_err(|e| format!("edited text layout: {e:?}"))?;
    if edited_layout.is_empty()
        || edited_layout == layout
        || last[..128 * 512 * 4] == text[..128 * 512 * 4]
    {
        return Err("text edit did not update layout and painted pixels".into());
    }
    save("edited.layout", &edited_layout)?;
    export(host, 1, "edited-text")?;
    let replay = apply(host, "replay", delta(true, &[edit, image]))?;
    if last != replay {
        let changed = last
            .chunks_exact(4)
            .zip(replay.chunks_exact(4))
            .filter(|(a, b)| a != b)
            .count();
        return Err(format!(
            "incremental and bulk replay differ at {changed} pixels"
        ));
    }
    println!("incremental and bulk replay match");
    effects::run(host)
}
