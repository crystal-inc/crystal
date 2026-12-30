use super::*;
use skia_safe::{shaders, surfaces, Color, Image, Paint, Rect, Shader, Surface};

const RED_FILL: &str = "half4 main(float2 p) { return half4(1, 0, 0, 1); }";

fn inputs(w: f32, h: f32) -> BuiltinInputs {
    BuiltinInputs {
        time_s: 0.0,
        size: [w, h],
        pointer: None,
        prev_pointer: None,
        pressed: false,
        pixel_scale: 1.0,
    }
}

fn fill(source: &str, inputs: Vec<(&str, u8)>) -> ProgramDef {
    ProgramDef {
        role: Role::Fill,
        source: source.into(),
        inputs: inputs
            .into_iter()
            .map(|(n, c)| (n.to_string(), c))
            .collect(),
        pass: None,
        bleed: 0.0,
    }
}

fn raster(w: i32, h: i32) -> Option<Surface> {
    surfaces::raster_n32_premul((w, h))
}

fn paint_shader(shader: Shader, w: i32, h: i32) -> Image {
    let mut surface = raster(w, h).unwrap();
    let mut paint = Paint::default();
    paint.set_shader(shader);
    surface
        .canvas()
        .draw_rect(Rect::from_wh(w as f32, h as f32), &paint);
    surface.image_snapshot()
}

fn pixel(image: &Image, x: i32, y: i32) -> Color {
    let raster = image.make_raster_image(None, None).expect("raster image");
    raster.peek_pixels().expect("pixels").get_color((x, y))
}

fn has_diagnostic(store: &ProgramStore, wire_id: u32, needle: &str) -> bool {
    store
        .diagnostics()
        .iter()
        .any(|d| d.wire_id == wire_id && d.message.contains(needle))
}

// ---- registration ----

#[test]
fn compile_error_reports_the_authors_line_without_attaching_a_shader() {
    let mut store = ProgramStore::default();
    let src = "// line 1\n// line 2\nhalf4 main(float2 p) { return oops; }";
    let err = store.register(7, fill(src, vec![])).unwrap_err();
    assert!(err.contains("oops"), "{err}");
    assert!(err.contains("3:"), "expected line 3 in {err}");
    assert!(has_diagnostic(&store, 7, "oops"));
    assert!(store
        .fill_shader(7, &[], &inputs(10.0, 10.0), None)
        .is_none());
}

#[test]
fn a_failed_re_registration_detaches_the_previous_program() {
    let mut store = ProgramStore::default();
    store.register(1, fill(RED_FILL, vec![])).unwrap();
    assert!(store
        .register(1, fill("half4 main(float2 p) { return oops; }", vec![]))
        .is_err());
    assert!(store
        .fill_shader(1, &[], &inputs(10.0, 10.0), None)
        .is_none());
}

#[test]
fn same_source_registered_for_two_ids_compiles_once() {
    let mut store = ProgramStore::default();
    store.register(1, fill(RED_FILL, vec![])).unwrap();
    store.register(2, fill(RED_FILL, vec![])).unwrap();
    assert_eq!(store.compile_count(), 1);
    let shader = store
        .fill_shader(2, &[], &inputs(10.0, 10.0), None)
        .unwrap();
    assert_eq!(pixel(&paint_shader(shader, 10, 10), 5, 5), Color::RED);
}

#[test]
fn knob_changes_reuse_the_shader_and_mismatches_report_diagnostics() {
    let mut store = ProgramStore::default();
    let src = "uniform float speed; half4 main(float2 p) { return half4(speed, 0, 0, 1); }";
    // Both invalid declarations run before any definition retains the compiled effect.
    assert!(store.register(1, fill(src, vec![("speed", 2)])).is_err());
    assert!(has_diagnostic(&store, 1, "speed"));
    assert!(store.register(2, fill(src, vec![("missing", 1)])).is_err());
    assert!(has_diagnostic(&store, 2, "missing"));

    store.register(3, fill(src, vec![("speed", 1)])).unwrap();
    let compiles = store.compile_count();
    assert!(store
        .fill_shader(3, &[0.1, 0.2], &inputs(10.0, 10.0), None)
        .is_none());
    for v in [0.2, 0.4, 0.9] {
        assert!(store
            .fill_shader(3, &[v], &inputs(10.0, 10.0), None)
            .is_some());
    }
    assert_eq!(store.compile_count(), compiles);
}

#[test]
fn make_shader_failure_is_a_diagnostic() {
    let mut store = ProgramStore::default();
    // An author-declared child the engine never supplies.
    let src = "uniform shader extra; half4 main(float2 p) { return extra.eval(p); }";
    assert!(store.register(1, fill(src, vec![])).is_err());
    assert!(has_diagnostic(&store, 1, "shader"));
    assert!(store
        .fill_shader(1, &[], &inputs(10.0, 10.0), None)
        .is_none());
}

#[test]
fn register_rejects_source_over_16_kib() {
    let mut store = ProgramStore::default();
    let src = format!("{RED_FILL}{}", " ".repeat(MAX_SOURCE_BYTES));
    assert!(store.register(1, fill(&src, vec![])).is_err());
    assert!(!store.diagnostics().is_empty());
}

#[test]
fn register_rejects_more_than_16_inputs() {
    let mut store = ProgramStore::default();
    let names: Vec<String> = (0..17).map(|i| format!("k{i}")).collect();
    let decls: String = names
        .iter()
        .map(|n| format!("uniform float {n}; "))
        .collect();
    let src = format!("{decls}{RED_FILL}");
    let def = ProgramDef {
        inputs: names.iter().map(|n| (n.clone(), 1)).collect(),
        ..fill(&src, vec![])
    };
    assert!(store.register(1, def).is_err());
}

#[test]
fn every_reserved_name_is_refused_as_a_knob_and_the_previous_definition_stays() {
    const RESERVED: [&str; 12] = [
        "time",
        "size",
        "pointer",
        "prevPointer",
        "pointerInside",
        "pointerPressed",
        "pixelScale",
        "content",
        "prev",
        "state",
        "bufSize",
        "firstFrame",
    ];
    let mut store = ProgramStore::default();
    store.register(1, fill(RED_FILL, vec![])).unwrap();
    for name in RESERVED {
        let err = store
            .register(1, fill(RED_FILL, vec![(name, 1)]))
            .unwrap_err();
        assert!(err.contains(name), "{name}: {err}");
        assert!(has_diagnostic(&store, 1, name), "{name}: no diagnostic");
        store.take_diagnostics();
        assert!(
            store.fill_shader(1, &[], &inputs(4.0, 4.0), None).is_some(),
            "{name}: the previous definition was detached"
        );
    }
}

#[test]
fn register_and_unregister_clear_only_the_affected_ids_diagnostics() {
    let mut store = ProgramStore::default();
    let src = "half4 main(float2 p) { return oops; }";
    assert!(store.register(1, fill(src, vec![])).is_err());
    assert!(store.register(2, fill(src, vec![])).is_err());
    assert!(has_diagnostic(&store, 1, "oops"));
    assert!(has_diagnostic(&store, 2, "oops"));
    store.register(1, fill(RED_FILL, vec![])).unwrap();
    assert!(store.diagnostics().iter().all(|d| d.wire_id != 1));
    assert!(store.diagnostics().iter().any(|d| d.wire_id == 2));

    assert!(store.register(3, fill(src, vec![])).is_err());
    assert!(has_diagnostic(&store, 3, "oops"));
    store.unregister(2);
    assert!(store.diagnostics().iter().all(|d| d.wire_id != 2));
    assert!(store.diagnostics().iter().any(|d| d.wire_id == 3));
}

#[test]
fn register_rejects_bleed_over_512() {
    let mut store = ProgramStore::default();
    let def = ProgramDef {
        role: Role::Effect,
        bleed: 513.0,
        ..fill("half4 main(float2 p) { return content.eval(p); }", vec![])
    };
    assert!(store.register(1, def).is_err());
}

#[test]
fn diagnostics_are_bounded_and_the_newest_win() {
    let mut store = ProgramStore::default();
    for id in 0..(MAX_DIAGNOSTICS as u32 + 10) {
        let _ = store.register(id, fill("half4 main(float2 p) { return oops; }", vec![]));
    }
    assert_eq!(store.diagnostics().len(), MAX_DIAGNOSTICS);
    assert_eq!(store.diagnostics().first().unwrap().wire_id, 10);
    assert_eq!(
        store.diagnostics().last().unwrap().wire_id,
        MAX_DIAGNOSTICS as u32 + 9
    );
}

// ---- shaders ----

#[test]
fn knob_floats_map_to_inputs_in_order() {
    let mut store = ProgramStore::default();
    let src = "uniform float a; uniform half4 tint; uniform float b; \
               half4 main(float2 p) { return half4(a, tint.g, b, 1); }";
    store
        .register(1, fill(src, vec![("a", 1), ("tint", 4), ("b", 1)]))
        .unwrap();
    let knobs = [1.0, 0.0, 1.0, 0.0, 1.0, 0.0];
    let shader = store
        .fill_shader(1, &knobs, &inputs(4.0, 4.0), None)
        .unwrap();
    assert_eq!(
        pixel(&paint_shader(shader, 4, 4), 1, 1),
        Color::new(0xFFFF_FF00)
    );
}

#[test]
fn builtins_carry_size_pointer_and_prev_pointer() {
    let mut store = ProgramStore::default();
    let src = "half4 main(float2 p) { \
                 return half4(size.x / 100, pointerInside, prevPointer.x / 100, 1); }";
    store.register(1, fill(src, vec![])).unwrap();
    let mut i = inputs(50.0, 10.0);
    i.pointer = Some([5.0, 5.0]);
    i.prev_pointer = Some([100.0, 0.0]);
    let shader = store.fill_shader(1, &[], &i, None).unwrap();
    let px = pixel(&paint_shader(shader, 4, 4), 1, 1);
    assert!((px.r() as i32 - 128).abs() <= 1, "{px:?}");
    assert_eq!(px.g(), 255);
    assert_eq!(px.b(), 255);
}

#[test]
fn time_and_pointer_reads_are_told_apart() {
    let mut store = ProgramStore::default();
    store.register(1, fill(RED_FILL, vec![])).unwrap();
    store
        .register(
            2,
            fill(
                "half4 main(float2 p) { return half4(fract(time)); }",
                vec![],
            ),
        )
        .unwrap();
    store
        .register(
            3,
            fill(
                "half4 main(float2 p) { return half4(prevPointer.x); }",
                vec![],
            ),
        )
        .unwrap();
    store
        .register(
            4,
            fill(
                "half4 main(float2 p) { return half4(pointerInside * fract(time)); }",
                vec![],
            ),
        )
        .unwrap();
    // A static program changes only with an edit.
    assert!(!store.animates(1) && !store.reads_pointer(1) && !store.is_live(1));
    // The clock animates it on every frame; the pointer does not move it.
    assert!(store.animates(2) && !store.reads_pointer(2) && store.is_live(2));
    // The pointer moves it; nothing else does.
    assert!(!store.animates(3) && store.reads_pointer(3) && store.is_live(3));
    // Both.
    assert!(store.animates(4) && store.reads_pointer(4));
    assert!(!store.is_live(99) && !store.animates(99) && !store.reads_pointer(99));
}

#[test]
fn a_usage_holds_the_clock_only_when_every_read_is_multiplied_by_zero() {
    let stops = |body: &str| {
        let source = format!("uniform float2 at; uniform float speed; uniform float other; {body}");
        let inputs = [("at", 2), ("speed", 1), ("other", 1)].map(|(n, c)| (n.to_string(), c));
        super::clock_rates(&source, &inputs)
    };
    let main = |e: &str| format!("half4 main(float2 p) {{ return half4({e}); }}");
    assert_eq!(stops(&main("fract(time*speed+1.)")), Some(vec![vec![2]]));
    assert_eq!(
        stops(&main("sin(.1 * time /* s */ * speed) + -time * other")),
        Some(vec![vec![2], vec![3]]),
        "each of several"
    );
    for (e, rates) in [
        ("speed * time", vec![2]),
        ("time * 0.1 * speed", vec![2]),
        ("time / 10. * speed", vec![2]),
        ("speed * .5 * time", vec![2]),
        ("p.x * time * other * speed / p.y", vec![3, 2]),
    ] {
        assert_eq!(stops(&main(e)), Some(vec![rates]), "{e}");
    }
    for live in [
        "time",
        "time * speed + time",
        "1. / speed * time",
        "at.speed * time",
        "time / other",
        "time * sin(speed)",
        "1. / time * speed",
        "time * (speed + 1.)",
        "time * at.x",
        "time * speed2",
        "p.x",
    ] {
        assert_eq!(stops(&main(live)), None, "{live}");
    }
    // The name may mean something else where it is read.
    assert_eq!(
        stops("half4 main(float2 p) { float speed = 1.; return half4(time * speed); }"),
        None
    );

    assert_eq!(
        stops("half4 main(float2 p) { float a, speed; set(speed); return half4(time * speed); }"),
        None
    );
    assert_eq!(stops(&main("time /** a **/ * speed /* b */")), None);

    let mut store = ProgramStore::default();
    let source = "uniform float speed; half4 main(float2 p) { return half4(fract(time * speed)); }";
    store.register(1, fill(source, vec![("speed", 1)])).unwrap();
    assert!(store.animates(1));
    assert!(store.animates_with(1, &[0.5]) && !store.animates_with(1, &[0.0]));
    assert!(store.animates_with(1, &[]), "a usage it cannot read");
}

#[test]
fn effect_shader_transforms_content_on_cpu_raster() {
    let mut store = ProgramStore::default();
    let def = ProgramDef {
        role: Role::Effect,
        bleed: 8.0,
        ..fill(
            "half4 main(float2 p) { half4 c = content.eval(p); return half4(1 - c.rgb, 1); }",
            vec![],
        )
    };
    store.register(1, def).unwrap();
    let content = shaders::color(Color::BLACK);
    let shader = store
        .effect_shader(1, &[], &inputs(10.0, 10.0), content)
        .unwrap();
    assert_eq!(pixel(&paint_shader(shader, 10, 10), 5, 5), Color::WHITE);
    // A fill program is not an effect.
    store.register(2, fill(RED_FILL, vec![])).unwrap();
    assert!(store
        .effect_shader(2, &[], &inputs(10.0, 10.0), shaders::color(Color::BLACK))
        .is_none());
}

// ---- state ----

/// Each step adds `rate` to red; a reset starts from black.
const COUNTER_PASS: &str = "uniform float rate;\n\
half4 main(float2 p) {\n\
  half r = firstFrame > 0.5 ? 0 : min(prev.eval(p).r + half(rate), 1);\n\
  return half4(r, 0, 0, 1);\n\
}";
const STATE_MAIN: &str = "half4 main(float2 p) { return state.eval(p * bufSize / size); }";

fn counter_store() -> ProgramStore {
    let mut store = ProgramStore::default();
    let def = ProgramDef {
        pass: Some(PassDef {
            source: COUNTER_PASS.into(),
            resolution_scale: 1.0,
        }),
        ..fill(STATE_MAIN, vec![("rate", 1)])
    };
    store.register(1, def).unwrap();
    store
}

fn step(store: &mut ProgramStore, node: u32, size: [f32; 2], rate: f32, frame: u64) -> Image {
    store
        .step_state(
            node,
            1,
            &[rate],
            &inputs(size[0], size[1]),
            frame,
            &mut raster,
        )
        .expect("state")
}

#[test]
fn state_steps_once_per_frame() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    let once = pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 1), 2, 2);
    assert!(once.r() > 0);
    // A node painted into several tiles asks again in the same frame.
    let again = pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 1), 2, 2);
    assert_eq!(again, once);
}

#[test]
fn state_survives_knob_change() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    let before = pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 1), 2, 2).r();
    let after = pixel(&step(&mut store, 10, [8.0, 8.0], 0.5, 2), 2, 2).r();
    assert!(after > before, "a knob change must not restart the state");
}

#[test]
fn state_resets_on_resize() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    assert!(pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 1), 2, 2).r() > 0);
    let resized = step(&mut store, 10, [12.0, 6.0], 0.25, 2);
    assert_eq!((resized.width(), resized.height()), (12, 6));
    assert_eq!(pixel(&resized, 2, 2).r(), 0);
}

#[test]
fn state_buffer_is_capped_at_2048() {
    let mut store = counter_store();
    let image = step(&mut store, 10, [50_000.0, 50_000.0], 0.25, 0);
    assert_eq!(
        (image.width(), image.height()),
        (MAX_STATE_SIDE, MAX_STATE_SIDE)
    );
}

#[test]
fn state_resets_on_resize_above_the_cap() {
    let mut store = counter_store();
    step(&mut store, 10, [3000.0, 3000.0], 0.25, 0);
    assert!(pixel(&step(&mut store, 10, [3000.0, 3000.0], 0.25, 1), 2, 2).r() > 0);
    // Capped buffer dims do not change, the layer does: the state restarts.
    let resized = step(&mut store, 10, [3500.0, 3000.0], 0.25, 2);
    assert_eq!(pixel(&resized, 2, 2).r(), 0);
}

#[test]
fn state_resets_when_the_source_changes() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    assert!(pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 1), 2, 2).r() > 0);
    let def = ProgramDef {
        pass: Some(PassDef {
            source: format!("// edited\n{COUNTER_PASS}"),
            resolution_scale: 1.0,
        }),
        ..fill(STATE_MAIN, vec![("rate", 1)])
    };
    store.register(1, def).unwrap();
    assert_eq!(
        pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 2), 2, 2).r(),
        0
    );
}

#[test]
fn state_bytes_count_both_buffers_until_the_node_or_program_is_removed() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    step(&mut store, 11, [4.0, 2.0], 0.25, 0);
    assert_eq!(store.state_count(), 2);
    assert_eq!(store.state_bytes(), 2 * 4 * (8 * 8 + 4 * 2));
    store.drop_node_state(10);
    assert_eq!(store.state_count(), 1);
    assert_eq!(store.state_bytes(), 2 * 4 * (4 * 2));
    store.unregister(1);
    assert_eq!(store.state_count(), 0);
    assert_eq!(store.state_bytes(), 0);
}

#[test]
fn stateful_fill_samples_the_state_buffer_after_a_valid_step() {
    let mut store = counter_store();
    let stepped = store.step_state(10, 1, &[], &inputs(8.0, 8.0), 0, &mut raster);
    assert!(stepped.is_none());
    assert!(has_diagnostic(&store, 1, "knob"));
    assert_eq!(store.state_count(), 0);

    step(&mut store, 10, [8.0, 8.0], 0.5, 0);
    let state = step(&mut store, 10, [8.0, 8.0], 0.5, 1);
    assert!(store
        .fill_shader(1, &[0.5], &inputs(8.0, 8.0), None)
        .is_none());
    let shader = store
        .fill_shader(1, &[0.5], &inputs(8.0, 8.0), Some(&state))
        .unwrap();
    assert!(pixel(&paint_shader(shader, 8, 8), 4, 4).r() > 0);
}

#[test]
fn frame_builtins_map_the_pointer_into_node_space_and_scale_pixels() {
    use super::ProgramFrame;
    use skia_safe::Matrix;
    let frame = ProgramFrame {
        time_s: 1.5,
        pointer_world: Some([130.0, 70.0]),
        prev_pointer_world: None,
        pressed: true,
        frame: 7,
        frozen: false,
    };
    // A node at (100, 50), drawn at twice its size by its ancestors.
    let world = Matrix::translate((100.0, 50.0)) * Matrix::scale((2.0, 2.0));
    let inputs = frame.builtins(&world, [40.0, 20.0], 1.5);
    assert_eq!(inputs.pointer, Some([15.0, 10.0]));
    assert_eq!(inputs.prev_pointer, None);
    assert_eq!(inputs.size, [40.0, 20.0]);
    assert_eq!(inputs.time_s, 1.5);
    assert!(inputs.pressed);
    assert_eq!(inputs.pixel_scale, 3.0, "live factor × ancestor scale");

    // A turn keeps the pixel density.
    let turned = Matrix::rotate_deg(30.0);
    assert!((frame.builtins(&turned, [1.0, 1.0], 2.0).pixel_scale - 2.0).abs() < 1e-5);
}

#[test]
fn check_usage_refuses_and_reports_once_a_wrong_role_or_knob_count() {
    let mut store = ProgramStore::default();
    assert!(
        !store.check_usage(1, Role::Fill, 0),
        "unregistered: no draw"
    );
    assert!(
        store.diagnostics().is_empty(),
        "…and no report: it may still arrive"
    );

    store
        .register(
            1,
            fill(
                "uniform float a; half4 main(float2 p) { return half4(a); }",
                vec![("a", 1)],
            ),
        )
        .unwrap();
    assert!(store.check_usage(1, Role::Fill, 1));
    for _ in 0..3 {
        assert!(!store.check_usage(1, Role::Fill, 2));
        assert!(!store.check_usage(1, Role::Effect, 1));
    }
    let messages: Vec<_> = store
        .diagnostics()
        .iter()
        .map(|d| d.message.as_str())
        .collect();
    assert_eq!(
        messages,
        vec![
            "expected 1 knob floats, got 2",
            "program is a fill but is used as an effect"
        ]
    );
}

/// A node with two stateful program fills keeps two independent states.
#[test]
fn one_node_keeps_one_state_per_program() {
    let mut store = counter_store();
    let def = ProgramDef {
        pass: Some(PassDef {
            source: COUNTER_PASS.into(),
            resolution_scale: 1.0,
        }),
        ..fill(STATE_MAIN, vec![("rate", 1)])
    };
    store.register(2, def).unwrap();
    let step_with = |store: &mut ProgramStore, wire: u32, frame: u64| {
        let image = store
            .step_state(10, wire, &[0.25], &inputs(8.0, 8.0), frame, &mut raster)
            .expect("state");
        pixel(&image, 2, 2).r()
    };
    assert_eq!(step_with(&mut store, 1, 0), 0, "first frame of program 1");
    assert_eq!(step_with(&mut store, 2, 0), 0, "first frame of program 2");
    assert!(step_with(&mut store, 1, 1) > 0, "program 1 continues");
    assert!(step_with(&mut store, 2, 1) > 0, "program 2 continues");
    assert_eq!(store.state_count(), 2);
}

/// A node's states are released when it no longer paints with a program, and
/// all of them at once when the id space is replaced.
#[test]
fn node_states_are_released_by_usage_and_cleared_wholesale() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    step(&mut store, 11, [8.0, 8.0], 0.25, 0);
    store.retain_node_states(10, &[7]);
    assert_eq!(store.state_count(), 1, "10 no longer uses program 1");
    store.retain_node_states(11, &[1]);
    assert_eq!(store.state_count(), 1, "11 still does");
    store.clear_states();
    assert_eq!(store.state_count(), 0);
}

// ---- state budget ----

#[test]
fn a_state_past_the_byte_cap_is_reported_once_and_not_allocated() {
    let mut store = counter_store();
    // Room for one 8 × 8 state (512 bytes), not two.
    store.set_state_byte_cap(800);
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    let mut allocations = 0;
    let mut counting = |w: i32, h: i32| {
        allocations += 1;
        raster(w, h)
    };
    for frame in 1..4 {
        let refused = store.step_state(11, 1, &[0.25], &inputs(8.0, 8.0), frame, &mut counting);
        assert!(refused.is_none(), "frame {frame}");
    }
    assert_eq!(allocations, 0, "nothing is allocated past the cap");
    assert_eq!(store.state_count(), 1);
    let reports = store
        .diagnostics()
        .iter()
        .filter(|d| d.wire_id == 1 && d.message.contains("state buffers would exceed"))
        .count();
    assert_eq!(reports, 1, "{:?}", store.diagnostics());
    // The held state keeps stepping.
    assert!(pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 1), 2, 2).r() > 0);
}

#[test]
fn evicted_states_are_the_cold_ones_and_restart_on_return() {
    let mut store = counter_store();
    step(&mut store, 10, [8.0, 8.0], 0.25, 0);
    step(&mut store, 11, [8.0, 8.0], 0.25, 0);
    step(&mut store, 10, [8.0, 8.0], 0.25, 1);
    assert!(pixel(&step(&mut store, 11, [8.0, 8.0], 0.25, 2), 2, 2).r() > 0);
    // 10 was last stepped at frame 1, 11 at frame 2.
    let (freed, dropped) = store.evict_states(2, usize::MAX);
    assert_eq!((freed, dropped), (512, 1));
    assert_eq!(store.state_count(), 1);
    assert_eq!(
        pixel(&step(&mut store, 10, [8.0, 8.0], 0.25, 3), 2, 2).r(),
        0,
        "a released state starts again"
    );
    assert!(pixel(&step(&mut store, 11, [8.0, 8.0], 0.25, 3), 2, 2).r() > 0);
}

#[test]
fn state_eviction_stops_once_enough_is_freed_oldest_first() {
    let mut store = counter_store();
    for (node, frame) in [(10, 0), (11, 1), (12, 2)] {
        step(&mut store, node, [8.0, 8.0], 0.25, frame);
    }
    assert_eq!(store.evict_states(10, 1), (512, 1));
    assert!(
        store.current_state(10, 1, [8.0, 8.0]).is_none(),
        "the oldest goes"
    );
    assert!(store.current_state(11, 1, [8.0, 8.0]).is_some());
}

// ---- diagnostics readback ----

#[test]
fn diagnostics_are_drained_once_and_bounded() {
    let mut store = ProgramStore::default();
    assert!(store.register(7, fill("not sksl", vec![])).is_err());
    let json = store.take_diagnostics_json();
    let parsed: serde_json::Value = serde_json::from_slice(&json).expect("valid JSON");
    let entries = parsed.as_array().expect("array");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["wireId"], 7);
    assert!(entries[0]["message"]
        .as_str()
        .unwrap()
        .contains("compile error"));
    // Drained: a second read is empty.
    assert_eq!(store.take_diagnostics_json(), b"[]");

    // Many long messages stay under the cap and the output stays valid JSON.
    for id in 0..MAX_DIAGNOSTICS as u32 {
        store.report(id, "x\"\n".repeat(2000));
    }
    let json = store.take_diagnostics_json();
    assert!(json.len() <= MAX_DIAGNOSTICS_JSON_BYTES);
    let parsed: serde_json::Value = serde_json::from_slice(&json).expect("valid JSON");
    assert!(!parsed.as_array().unwrap().is_empty());
}

#[test]
fn compile_diagnostics_keep_the_authors_line_numbers() {
    let mut store = ProgramStore::default();
    let source = "half4 main(float2 p) {\n  return nope;\n}";
    assert!(store.register(3, fill(source, vec![])).is_err());
    let json = String::from_utf8(store.take_diagnostics_json()).unwrap();
    assert!(json.contains("error: 2:"), "{json}");
}
