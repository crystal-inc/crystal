//! Public `RenderState` regression oracles for Slice exports whose painted
//! instance occurrence differs from the raw component source tree.
//!
//! These fixtures intentionally keep component sources below a hidden library
//! root and never render a frame before export. Image bytes and base text are
//! therefore cold: the export pre-pass itself must discover the resources used
//! by the effective occurrence that the paint walk will compose.

#![cfg(all(target_os = "macos", feature = "metal"))]

use std::sync::Arc;

use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_interpret::hayro_syntax::Pdf;
use hayro::vello_cpu::color::{AlphaColor, Srgb};
use hayro::{RenderCache, RenderSettings, render};
use render_core::delta::generated_layout_v2::{
    AUTO_RESIZE_FIXED, BLEND_NORMAL, CORE_FLAG_VISIBLE, DELTA_MAGIC_BYTES, DELTA_V2_VERSION,
    HEADER_FLAG_BULK, IMAGE_FIT_FILL, KIND_FRAME, KIND_IMAGE, KIND_INSTANCE, KIND_RECT, KIND_SLICE,
    KIND_TEXT, LIST_STYLE_NONE, OFFSET__RESERVED, OFFSET_BLENDMODE, OFFSET_FLAGS, OFFSET_H,
    OFFSET_ID, OFFSET_KIND, OFFSET_OPACITY, OFFSET_PARENT, OFFSET_SECTIONMASK, OFFSET_W, OFFSET_X,
    OFFSET_Y, OP_UPSERT, PAINT_SOLID, SECTION_BIT_COMPONENT_PROPS, SECTION_BIT_FILLS,
    SECTION_BIT_IMAGE, SECTION_BIT_TEXT, TEXT_ALIGN_LEFT, TEXT_TRUNCATION_NONE, UPSERT_CORE_SIZE,
    VERTICAL_ALIGN_TOP,
};
use render_core::render::{
    ExportOutcome, ExportStatus, InstantClock, NodeExportRequest, RenderState, Viewport,
};
use skia_safe::{
    AlphaType, Color, ColorType, Data, EncodedImageFormat, Image, ImageInfo, image::CachingHint,
    surfaces,
};

const PNG: u32 = 0;
const JPEG: u32 = 1;
const SLICE_ID: u32 = 90;
const ASSET_ID: u32 = 7;
const W: i32 = 160;
const H: i32 = 80;

#[allow(clippy::too_many_arguments)]
fn core(
    id: u32,
    parent: u32,
    kind: u8,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    visible: bool,
    sections: u16,
    instance_variant: u32,
) -> Vec<u8> {
    let mut out = vec![0; UPSERT_CORE_SIZE];
    out[OFFSET_ID..OFFSET_ID + 4].copy_from_slice(&id.to_le_bytes());
    out[OFFSET_PARENT..OFFSET_PARENT + 4].copy_from_slice(&parent.to_le_bytes());
    out[OFFSET_KIND] = kind;
    out[OFFSET_FLAGS] = if visible { CORE_FLAG_VISIBLE } else { 0 };
    out[OFFSET_BLENDMODE] = BLEND_NORMAL;
    out[OFFSET_X..OFFSET_X + 4].copy_from_slice(&x.to_le_bytes());
    out[OFFSET_Y..OFFSET_Y + 4].copy_from_slice(&y.to_le_bytes());
    out[OFFSET_W..OFFSET_W + 4].copy_from_slice(&w.to_le_bytes());
    out[OFFSET_H..OFFSET_H + 4].copy_from_slice(&h.to_le_bytes());
    out[OFFSET_OPACITY..OFFSET_OPACITY + 4].copy_from_slice(&1.0f32.to_le_bytes());
    out[OFFSET_SECTIONMASK..OFFSET_SECTIONMASK + 2].copy_from_slice(&sections.to_le_bytes());
    out[OFFSET__RESERVED..OFFSET__RESERVED + 4].copy_from_slice(&instance_variant.to_le_bytes());
    out
}

fn header(count: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&DELTA_MAGIC_BYTES);
    out.extend_from_slice(&DELTA_V2_VERSION.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&HEADER_FLAG_BULK.to_le_bytes());
    out
}

fn push(out: &mut Vec<u8>, core: &[u8], sections: &[u8]) {
    out.push(OP_UPSERT);
    out.extend_from_slice(&[0; 3]);
    out.extend_from_slice(&((UPSERT_CORE_SIZE + sections.len()) as u32).to_le_bytes());
    out.extend_from_slice(core);
    out.extend_from_slice(sections);
}

fn fills(rgba: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&1u16.to_le_bytes());
    out.push(1);
    out.push(BLEND_NORMAL);
    out.extend_from_slice(&[0; 2]);
    out.extend_from_slice(&1.0f32.to_le_bytes());
    out.push(PAINT_SOLID);
    out.extend_from_slice(&rgba.to_le_bytes());
    out
}

fn image_section() -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&ASSET_ID.to_le_bytes());
    out.push(IMAGE_FIT_FILL);
    out.extend_from_slice(&[0; 3]);
    out
}

fn text_section(text: &str) -> Vec<u8> {
    let blob = text.as_bytes();
    let mut out = vec![
        AUTO_RESIZE_FIXED,
        VERTICAL_ALIGN_TOP,
        TEXT_TRUNCATION_NONE,
        0,
    ];
    out.extend_from_slice(&(-1i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&[0; 2]);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.push(TEXT_ALIGN_LEFT);
    out.push(LIST_STYLE_NONE);
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0f32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&[0; 2]);
    let mut span = vec![0; 52];
    span[0..4].copy_from_slice(&1u32.to_le_bytes());
    span[8..12].copy_from_slice(&(blob.len() as u32).to_le_bytes());
    span[12..16].copy_from_slice(&28f32.to_le_bytes());
    span[16..20].copy_from_slice(&400i32.to_le_bytes());
    span[20..24].copy_from_slice(&0x000000FFu32.to_le_bytes());
    out.extend_from_slice(&span);
    out.extend_from_slice(blob);
    out
}

fn refs(visible: u32, main_component: u32) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&visible.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&main_component.to_le_bytes());
    out
}

fn bool_props(definition: u32, value: bool) -> Vec<u8> {
    let mut out = refs(0, 0);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&definition.to_le_bytes());
    out.push(0);
    out.push(u8::from(value));
    out
}

fn ref_props(definition: u32, target: u32) -> Vec<u8> {
    let mut out = refs(0, 0);
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&definition.to_le_bytes());
    out.push(2);
    out.extend_from_slice(&target.to_le_bytes());
    out
}

fn nested_swap_ref(definition: u32) -> Vec<u8> {
    let mut out = refs(0, definition);
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn hidden_library(out: &mut Vec<u8>) {
    push(
        out,
        &core(
            100, 0, KIND_FRAME, 0.0, 0.0, W as f32, H as f32, false, 0, 0,
        ),
        &[],
    );
}

fn slice(out: &mut Vec<u8>) {
    push(
        out,
        &core(
            SLICE_ID, 0, KIND_SLICE, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
}

fn visibility_revealed_resources() -> Vec<u8> {
    let mut out = header(7);
    hidden_library(&mut out);
    push(
        &mut out,
        &core(
            10, 100, KIND_FRAME, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
    let mut image = image_section();
    image.extend_from_slice(&refs(1, 0));
    push(
        &mut out,
        &core(
            11,
            10,
            KIND_IMAGE,
            10.0,
            10.0,
            40.0,
            40.0,
            false,
            SECTION_BIT_IMAGE | SECTION_BIT_COMPONENT_PROPS,
            0,
        ),
        &image,
    );
    let mut text = text_section("VISIBLE");
    text.extend_from_slice(&refs(1, 0));
    push(
        &mut out,
        &core(
            12,
            10,
            KIND_TEXT,
            60.0,
            8.0,
            95.0,
            50.0,
            false,
            SECTION_BIT_TEXT | SECTION_BIT_COMPONENT_PROPS,
            0,
        ),
        &text,
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            W as f32,
            H as f32,
            true,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &bool_props(1, true),
    );
    slice(&mut out);
    // A harmless root proves the declared record count and document-root walk are real.
    push(
        &mut out,
        &core(101, 0, KIND_RECT, 300.0, 0.0, 1.0, 1.0, true, 0, 0),
        &[],
    );
    out
}

fn nested_swapped_resources() -> Vec<u8> {
    let mut out = header(9);
    hidden_library(&mut out);
    push(
        &mut out,
        &core(
            10, 100, KIND_FRAME, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
    push(
        &mut out,
        &core(
            11,
            10,
            KIND_INSTANCE,
            0.0,
            0.0,
            W as f32,
            H as f32,
            true,
            SECTION_BIT_COMPONENT_PROPS,
            30,
        ),
        &nested_swap_ref(2),
    );
    push(
        &mut out,
        &core(
            30, 100, KIND_FRAME, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
    push(
        &mut out,
        &core(
            40, 100, KIND_FRAME, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
    push(
        &mut out,
        &core(
            41,
            40,
            KIND_IMAGE,
            10.0,
            10.0,
            40.0,
            40.0,
            true,
            SECTION_BIT_IMAGE,
            0,
        ),
        &image_section(),
    );
    push(
        &mut out,
        &core(
            42,
            40,
            KIND_TEXT,
            60.0,
            8.0,
            95.0,
            50.0,
            true,
            SECTION_BIT_TEXT,
            0,
        ),
        &text_section("SWAPPED"),
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            W as f32,
            H as f32,
            true,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &ref_props(2, 40),
    );
    slice(&mut out);
    out
}

fn effectively_hidden_raw_cycle() -> Vec<u8> {
    let mut out = header(5);
    hidden_library(&mut out);
    push(
        &mut out,
        &core(
            10, 100, KIND_FRAME, 0.0, 0.0, W as f32, H as f32, true, 0, 0,
        ),
        &[],
    );
    let mut cycle_props = refs(1, 0);
    cycle_props.extend_from_slice(&0u16.to_le_bytes());
    push(
        &mut out,
        &core(
            11,
            10,
            KIND_INSTANCE,
            0.0,
            0.0,
            W as f32,
            H as f32,
            true,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &cycle_props,
    );
    push(
        &mut out,
        &core(
            20,
            0,
            KIND_INSTANCE,
            0.0,
            0.0,
            W as f32,
            H as f32,
            true,
            SECTION_BIT_COMPONENT_PROPS,
            10,
        ),
        &bool_props(1, false),
    );
    slice(&mut out);
    out
}

fn ordinary_scene() -> Vec<u8> {
    let mut out = header(2);
    push(
        &mut out,
        &core(
            1,
            0,
            KIND_RECT,
            0.0,
            0.0,
            32.0,
            24.0,
            true,
            SECTION_BIT_FILLS,
            0,
        ),
        &fills(0xE02020FF),
    );
    push(
        &mut out,
        &core(
            2,
            0,
            KIND_RECT,
            0.0,
            0.0,
            32.0,
            24.0,
            true,
            SECTION_BIT_FILLS,
            0,
        ),
        &fills(0x2040E0FF),
    );
    out
}

fn solid_red_png() -> Vec<u8> {
    let mut surface = surfaces::raster_n32_premul((4, 4)).expect("raster surface");
    surface.canvas().clear(Color::from_rgb(224, 32, 32));
    surface
        .image_snapshot()
        .encode(None, EncodedImageFormat::PNG, None)
        .expect("encode fixture PNG")
        .as_bytes()
        .to_vec()
}

fn state(scene: &[u8]) -> Option<RenderState> {
    let (ctx, screen) = render_core::platform::metal::offscreen_pair(256, 128)?;
    let mut state = RenderState::new(
        ctx,
        screen,
        Viewport {
            surface_w: 256.0,
            surface_h: 128.0,
            ..Viewport::default()
        },
    );
    render_core::testing::configure_test_background(&mut state);
    assert_eq!(state.apply_deltas(scene), 0, "fixture delta must apply");
    Some(state)
}

fn drive(state: &mut RenderState, node_id: u32, format: u32) -> ExportOutcome {
    let id = state.begin_node_export(NodeExportRequest {
        node_id,
        scale: 1.0,
        format,
        quality: 100,
        contents_only: true,
    });
    let clock = InstantClock::default();
    for _ in 0..1000 {
        match state.export_status(id) {
            ExportStatus::Unknown => panic!("request {id} disappeared"),
            ExportStatus::Queued | ExportStatus::Active => {
                state.export_step(f64::INFINITY, &clock);
            }
            ExportStatus::Completed
            | ExportStatus::Rejected
            | ExportStatus::Cancelled
            | ExportStatus::Failed
            | ExportStatus::ResourceLimit
            | ExportStatus::ResourceBytes
            | ExportStatus::SceneCycle => return state.take_export_outcome(id).expect("outcome"),
        }
    }
    panic!("export did not terminalize")
}

fn completed(outcome: ExportOutcome) -> Vec<u8> {
    match outcome {
        ExportOutcome::Completed(bytes) => bytes,
        other => panic!("expected completed export, got {other:?}"),
    }
}

fn rgba(bytes: &[u8]) -> (i32, i32, Vec<u8>) {
    let image = Image::from_encoded(Data::new_copy(bytes)).expect("decode raster output");
    let (w, h) = (image.width(), image.height());
    let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
    let mut out = vec![0; w as usize * h as usize * 4];
    assert!(image.read_pixels(&info, &mut out, w as usize * 4, (0, 0), CachingHint::Allow));
    (w, h, out)
}

fn pdf_rgba(bytes: Vec<u8>) -> (i32, i32, Vec<u8>) {
    let pdf = Pdf::new(Arc::new(bytes)).expect("parse public PDF output");
    let pages = pdf.pages();
    assert_eq!(pages.len(), 1);
    let pixmap = render(
        &pages[0],
        &RenderCache::new(),
        &InterpreterSettings::default(),
        &RenderSettings {
            x_scale: 1.0,
            y_scale: 1.0,
            width: None,
            height: None,
            bg_color: AlphaColor::<Srgb>::new([1.0, 1.0, 1.0, 1.0]),
        },
    );
    rgba(&pixmap.into_png().expect("encode rendered PDF"))
}

fn assert_resources_visible(label: &str, pixels: &(i32, i32, Vec<u8>)) {
    let (w, h, bytes) = pixels;
    assert_eq!((*w, *h), (W, H), "{label}: exact Slice bounds");
    let at = |x: usize, y: usize| {
        let i = (y * *w as usize + x) * 4;
        [bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]
    };
    let image = at(30, 30);
    assert!(
        image[0] > 180 && image[1] < 100 && image[2] < 100,
        "{label}: cold encoded image must paint red, got {image:?}"
    );
    let dark = (5usize..55)
        .flat_map(|y| (58usize..158).map(move |x| at(x, y)))
        .filter(|p| p[0] < 100 && p[1] < 100 && p[2] < 100 && p[3] > 100)
        .count();
    assert!(
        dark > 40,
        "{label}: base text must paint visible ink, got {dark} dark pixels"
    );
}

fn assert_scene_resources(scene: &[u8], fixture: &str) {
    for (format, label) in [(PNG, "PNG"), (JPEG, "JPG")] {
        let Some(mut state) = state(scene) else {
            eprintln!("{fixture}: no Metal device; skipping");
            return;
        };
        state.register_asset(ASSET_ID, solid_red_png());
        let pixels = rgba(&completed(drive(&mut state, SLICE_ID, format)));
        assert_resources_visible(&format!("{fixture} {label}"), &pixels);
    }
    let Some(mut state) = state(scene) else {
        return;
    };
    state.register_asset(ASSET_ID, solid_red_png());
    let (bytes, _report) = state
        .export_node_pdf(SLICE_ID, true)
        .expect("Slice PDF export");
    assert_resources_visible(&format!("{fixture} PDF"), &pdf_rgba(bytes));
}

#[test]
fn slice_visibility_override_prepares_cold_image_and_base_text() {
    assert_scene_resources(&visibility_revealed_resources(), "visibility override");
}

#[test]
fn slice_nested_swap_prepares_the_outer_scope_target_resources() {
    assert_scene_resources(&nested_swapped_resources(), "nested swap");
}

#[test]
fn slice_effectively_hidden_raw_cycle_does_not_fail_export() {
    let scene = effectively_hidden_raw_cycle();
    for format in [PNG, JPEG] {
        let Some(mut state) = state(&scene) else {
            eprintln!("hidden cycle: no Metal device; skipping");
            return;
        };
        let bytes = completed(drive(&mut state, SLICE_ID, format));
        let (w, h, _) = rgba(&bytes);
        assert_eq!((w, h), (W, H));
    }
    let Some(mut state) = state(&scene) else {
        return;
    };
    let (bytes, _) = state
        .export_node_pdf(SLICE_ID, true)
        .expect("hidden occurrence must not expose raw cycle");
    let (w, h, _) = pdf_rgba(bytes);
    assert_eq!((w, h), (W, H));
}

#[test]
fn ordinary_non_slice_export_remains_scoped_to_its_requested_subtree() {
    for format in [PNG, JPEG] {
        let Some(mut state) = state(&ordinary_scene()) else {
            eprintln!("ordinary compatibility: no Metal device; skipping");
            return;
        };
        let pixels = rgba(&completed(drive(&mut state, 1, format)));
        assert_eq!((pixels.0, pixels.1), (32, 24));
        let center = &pixels.2[((12 * 32 + 16) * 4)..((12 * 32 + 16) * 4 + 4)];
        assert!(
            center[0] > 180 && center[2] < 100,
            "ordinary export leaked sibling root: {center:?}"
        );
    }
    let Some(mut state) = state(&ordinary_scene()) else {
        return;
    };
    let (bytes, _) = state.export_node_pdf(1, true).expect("ordinary PDF export");
    let pixels = pdf_rgba(bytes);
    assert_eq!((pixels.0, pixels.1), (32, 24));
    let center = &pixels.2[((12 * 32 + 16) * 4)..((12 * 32 + 16) * 4 + 4)];
    assert!(
        center[0] > 180 && center[2] < 100,
        "ordinary PDF leaked sibling root: {center:?}"
    );
}

// Live/export resource selection regressions on the same wire fixtures.
fn live_resource_scene(master_x: f32, instance: bool) -> Vec<u8> {
    let mut out = header(if instance { 3 } else { 1 });
    if instance {
        push(
            &mut out,
            &core(10, 0, KIND_FRAME, master_x, 0.0, 80.0, 80.0, true, 0, 0),
            &[],
        );
        push(
            &mut out,
            &core(
                11,
                10,
                KIND_IMAGE,
                10.0,
                10.0,
                40.0,
                40.0,
                true,
                SECTION_BIT_IMAGE,
                0,
            ),
            &image_section(),
        );
        push(
            &mut out,
            &core(20, 0, KIND_INSTANCE, 0.0, 0.0, 80.0, 80.0, true, 0, 10),
            &[],
        );
    } else {
        push(
            &mut out,
            &core(
                11,
                0,
                KIND_IMAGE,
                master_x,
                10.0,
                40.0,
                40.0,
                true,
                SECTION_BIT_IMAGE,
                0,
            ),
            &image_section(),
        );
    }
    out
}
fn live_resource_run(scene: &[u8]) -> (bool, [u8; 4], u32, u32) {
    let mut s = state(scene).expect("audit requires real Metal");
    s.register_asset(ASSET_ID, solid_red_png());
    let mut decodes = 0;
    let mut uploads = 0;
    for _ in 0..20 {
        s.render(16.0, &render_core::render::InstantClock::new());
        let m = render_core::metrics::frame_metrics();
        decodes += m.image_decodes;
        uploads += m.image_uploads;
    }
    let p = s.read_screen_rgba_for_test();
    let i = (30 * 256 + 30) * 4;
    (
        s.asset_texture_resident(ASSET_ID),
        p[i..i + 4].try_into().unwrap(),
        decodes,
        uploads,
    )
}
#[test]
fn live_resource_visible_image_reuses_loading() {
    let r = live_resource_run(&live_resource_scene(10.0, false));
    println!("ordinary {r:?}");
    assert!(r.0);
    assert_eq!(r.2, 1);
    assert_eq!(r.3, 1);
}
#[test]
fn live_resource_near_image_prefetches() {
    let r = live_resource_run(&live_resource_scene(700.0, false));
    println!("near {r:?}");
    assert!(r.0);
}
#[test]
fn live_resource_far_image_remains_cold() {
    let r = live_resource_run(&live_resource_scene(20000.0, false));
    println!("far {r:?}");
    assert!(!r.0);
    assert_eq!(r.2, 0);
    assert_eq!(r.3, 0);
}
#[test]
fn live_resource_near_master_control() {
    let r = live_resource_run(&live_resource_scene(0.0, true));
    println!("near master {r:?}");
    assert!(r.0 && r.1[0] > 180 && r.1[1] < 100);
}
#[test]
fn live_resource_far_master_visible_instance() {
    let r = live_resource_run(&live_resource_scene(20000.0, true));
    println!("far master visible instance {r:?}");
    assert!(
        r.0 && r.1[0] > 180 && r.1[1] < 100,
        "visible instance must prepare the image owned by its offscreen master"
    );
}

#[test]
fn live_resource_export_resolves_far_master_control() {
    let mut s = state(&live_resource_scene(20000.0, true)).expect("real Metal");
    s.register_asset(ASSET_ID, solid_red_png());
    let (w, h, p) = rgba(&completed(drive(&mut s, 20, PNG)));
    let i = (30 * w as usize + 30) * 4;
    let pixel = &p[i..i + 4];
    println!("export far master {w}x{h}: {pixel:?}");
    assert!(pixel[0] > 180 && pixel[1] < 100);
}

fn render_live_frames(state: &mut RenderState) {
    for _ in 0..24 {
        state.render(16.0, &render_core::render::InstantClock::new());
    }
}

fn live_pixel(state: &mut RenderState, x: usize, y: usize) -> [u8; 4] {
    let pixels = state.read_screen_rgba_for_test();
    pixels[(y * 256 + x) * 4..(y * 256 + x) * 4 + 4]
        .try_into()
        .unwrap()
}

#[test]
fn live_resource_visibility_override_and_nested_swap_match_export_image() {
    for scene in [visibility_revealed_resources(), nested_swapped_resources()] {
        let mut s = state(&scene).expect("real Metal required");
        s.register_asset(ASSET_ID, solid_red_png());
        render_live_frames(&mut s);
        assert_eq!(live_pixel(&mut s, 30, 30), [224, 32, 32, 255]);
    }
}

#[test]
fn live_resource_promoted_instances_refresh_after_late_rgba_and_replacement() {
    let mut scene = live_resource_scene(20_000.0, true);
    let new_header = header(5);
    scene[..new_header.len()].copy_from_slice(&new_header);
    for (id, x) in [(21, 80.0), (22, 160.0)] {
        push(
            &mut scene,
            &core(id, 0, KIND_INSTANCE, x, 0.0, 80.0, 80.0, true, 0, 10),
            &[],
        );
    }
    let mut s = state(&scene).expect("real Metal required");
    render_live_frames(&mut s);
    assert_eq!(live_pixel(&mut s, 30, 30), [204, 204, 204, 255]);
    s.register_asset_rgba(ASSET_ID, vec![224, 32, 32, 255], 1, 1);
    render_live_frames(&mut s);
    for x in [30, 110, 190] {
        assert_eq!(live_pixel(&mut s, x, 30), [224, 32, 32, 255]);
    }
    // Replace while users are offscreen; returning must not reuse their old pixels.
    s.set_viewport(-5_000.0, 0.0, 1.0, 256.0, 128.0, 1.0);
    render_live_frames(&mut s);
    s.register_asset_rgba(ASSET_ID, vec![32, 64, 224, 255], 1, 1);
    render_live_frames(&mut s);
    s.set_viewport(0.0, 0.0, 1.0, 256.0, 128.0, 1.0);
    render_live_frames(&mut s);
    for x in [30, 110, 190] {
        assert_eq!(live_pixel(&mut s, x, 30), [32, 64, 224, 255]);
    }
}

#[test]
fn live_resource_modifier_moves_cold_image_into_interest() {
    let mut s = state(&live_resource_scene(20_000.0, false)).expect("real Metal required");
    s.register_asset(ASSET_ID, solid_red_png());
    render_live_frames(&mut s);
    assert!(!s.asset_texture_resident(ASSET_ID));
    s.set_modifier(11, -19_990.0, 0.0);
    render_live_frames(&mut s);
    assert_eq!(live_pixel(&mut s, 30, 30), [224, 32, 32, 255]);
}
