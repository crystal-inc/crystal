//! Private fixtures and assertions for the live resource-plan owner.
use super::*;
use crate::render::text::{
    CachedText, OccurrenceTextLayoutKey, OccurrenceTextSource, TextLayoutProvider,
};
use crate::render::{Clock, FrameType, InstantClock};
use crate::scene::paint_data::{
    LetterSpacingUnit, LineHeightUnit, ListStyle, TextAlign, TextCase, TextDecoration,
};
use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind, PropValue, Shape};
use crate::scene::shapes_pool::{ShapeSource, ROOT_PARENT};
use crate::text::doc::{TextData, TextParagraph, TextSpan};
use std::cell::Cell;

mod keys;
mod lifecycle;
mod ownership;
mod retention;

fn text_data(content: &str) -> TextData {
    TextData {
        paragraphs: vec![TextParagraph {
            align: TextAlign::default(),
            list_style: ListStyle::default(),
            paragraph_spacing: 0.0,
            paragraph_indent: 0.0,
            list_level: 0,
            wrap_strategy: Default::default(),
            spans: vec![TextSpan {
                font_id: 0,
                font_alias: "inter-400-normal".to_string(),
                pm_start: 0,
                text: content.to_string(),
                font_size: 16.0,
                font_weight: 400,
                fills: vec![crate::scene::paint_data::Fill {
                    visible: true,
                    opacity: 1.0,
                    blend_mode: crate::scene::paint_data::BlendMode::Normal,
                    paint: crate::scene::paint_data::Paint::Solid { rgba: 0x000000FF },
                }],
                letter_spacing: 0.0,
                letter_spacing_unit: LetterSpacingUnit::default(),
                line_height: 0.0,
                line_height_unit: LineHeightUnit::default(),
                italic: false,
                text_case: TextCase::default(),
                decoration: TextDecoration::default(),
                decoration_style: 0,
                decoration_color: 0,
                decoration_thickness: 0.0,
                decoration_offset: 0.0,
            }],
        }],
        ..TextData::default()
    }
}

fn live_override_state() -> RenderState {
    let (ctx, screen) = crate::platform::metal::offscreen_pair(128, 128)
        .expect("native text preparation regression requires Metal");
    let mut state = RenderState::new(ctx, screen, crate::render::Viewport::default());
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: 11,
        parent: 10,
        kind: Kind::Text,
        w: 120.0,
        h: 30.0,
        text: Some(text_data("Base")),
        ..Shape::default()
    });
    state.pool.upsert(Shape {
        id: 20,
        parent: ROOT_PARENT,
        kind: Kind::Instance,
        instance_variant: Some(10),
        ..Shape::default()
    });
    state
}

fn fixture_state(instances: u32, props: bool) -> RenderState {
    let mut state = live_override_state();
    let mut variant = state.pool.get(10).unwrap().clone();
    variant.x = 10000.;
    variant.w = 120.;
    variant.h = 40.;
    state.pool.upsert(variant);
    let mut text = state.pool.get(11).unwrap().clone();
    text.component_prop_refs = props.then_some([None, Some(7), None]);
    state.pool.upsert(text);
    for n in 0..instances {
        state.pool.upsert(Shape {
            id: 20 + n,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            instance_variant: Some(10),
            x: 10. + n as f32 * 10.,
            y: 10.,
            w: 120.,
            h: 40.,
            component_props: props.then_some(vec![(7, PropValue::Text("Override".into()))]),
            ..Shape::default()
        });
    }
    state.set_background(0x00ffffff, 0, 0);
    state.set_viewport(0., 0., 1., 128., 128., 1.);
    tiles::reindex_grid(&mut state);
    state
}

fn fixture(instances: u32) -> RenderState {
    fixture_state(instances, true)
}

/// Until nothing is owed. On a clock that stands still, or a busy computer would run out
/// of the frame's time before the shared snapshots.
fn settle(state: &mut RenderState) {
    for _ in 0..64 {
        let outcome = state.render(1000.0, &crate::render::test_fixtures::FakeClock::new(0.0));
        if outcome == FrameType::Full
            && state.resource_needs.complete
            && !state.resource_needs.text.pending()
        {
            return;
        }
    }
    panic!("resource generation did not reach terminal scheduler state");
}

fn all_required_ready(state: &RenderState) -> bool {
    state.resource_needs.complete
        && !state.resource_needs.failed
        && state.resource_needs.text.failed_roots.is_empty()
        && state.resource_needs.text.required.keys().all(|root| {
            state
                .resource_needs
                .text
                .root_ready(*root, &state.text_override_layout)
        })
}

fn replace_value(state: &mut RenderState, value: &str) {
    let mut instance = state.pool.get(20).unwrap().clone();
    instance.component_props = Some(vec![(
        7,
        crate::scene::shape::PropValue::Text(value.into()),
    )]);
    state.pool.upsert(instance);
    tiles::reindex_grid(state);
}

fn normalized_font_fixture(register_before: bool) -> RenderState {
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides};
    let mut state = fixture(3);
    let mut source = state.pool.get(11).unwrap().clone();
    let mut text = source.text.take().unwrap();
    let span = &mut text.paragraphs[0].spans[0];
    span.font_id = 777;
    span.font_alias = "777-400-normal".into();
    span.text = "Typography".into();
    state.pool.upsert(source);
    for id in 20..23 {
        let mut instance = state.pool.get(id).unwrap().clone();
        instance.instance_overrides = Some(InstanceOverrides {
            hash: 404,
            records: vec![InstanceNodeOverride {
                source_id: 11,
                section_mask: crate::delta::generated_layout_v2::SECTION_BIT_TEXT,
                text: Some(text.clone()),
                ..Default::default()
            }],
        });
        state.pool.upsert(instance);
    }
    tiles::reindex_grid(&mut state);
    if register_before {
        register_normalized_font(&mut state);
    }
    state
}

fn register_normalized_font(state: &mut RenderState) {
    state.register_font(
        777,
        777,
        include_bytes!("../../../../../../testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf"),
        400,
        0,
        0,
    );
}

fn shared_inner_fixture() -> RenderState {
    use crate::scene::shape::{InstanceNodeOverride, InstanceOverrides, Kind, Shape};
    use crate::scene::shapes_pool::ROOT_PARENT;
    let template = fixture(1);
    let mut text = template.pool.get(11).unwrap().clone();
    text.w = 180.0;
    text.component_prop_refs = None;
    text.text.as_mut().unwrap().paragraphs[0].spans[0].text =
        "A caption that wraps in the narrow box".into();
    let (ctx, surface) =
        crate::platform::metal::offscreen_pair(2400, 128).expect("late owner test requires Metal");
    let mut state = RenderState::new(ctx, surface, crate::render::Viewport::default());
    state.set_background(0x00ffffff, 0, 0);
    state.set_viewport(0.0, 0.0, 1.0, 2400.0, 128.0, 1.0);
    state.set_fast_mode(false);
    state.pool.upsert(Shape {
        id: 10,
        parent: ROOT_PARENT,
        kind: Kind::Frame,
        x: 20000.0,
        w: 180.0,
        h: 40.0,
        ..Default::default()
    });
    state.pool.upsert(text);
    for (variant, nested, instance, x) in [(100, 101, 1000, 0.0), (200, 201, 2000, 2048.0)] {
        state.pool.upsert(Shape {
            id: variant,
            parent: ROOT_PARENT,
            kind: Kind::Frame,
            x: 10000.0,
            w: 180.0,
            h: 40.0,
            ..Default::default()
        });
        state.pool.upsert(Shape {
            id: nested,
            parent: variant,
            kind: Kind::Instance,
            instance_variant: Some(10),
            w: 180.0,
            h: 40.0,
            instance_overrides: Some(InstanceOverrides {
                hash: 505,
                records: vec![InstanceNodeOverride {
                    source_id: 11,
                    core_mask: crate::delta::generated_layout_v2::INSTANCE_OVERRIDE_CORE_FLAG_WIDTH,
                    width: 35.0,
                    ..Default::default()
                }],
            }),
            ..Default::default()
        });
        state.pool.upsert(Shape {
            id: instance,
            parent: ROOT_PARENT,
            kind: Kind::Instance,
            instance_variant: Some(variant),
            x,
            w: 180.0,
            h: 40.0,
            ..Default::default()
        });
    }
    tiles::reindex_grid(&mut state);
    state
}

struct ExpiredClock(Cell<f64>);
impl Clock for ExpiredClock {
    fn now_ms(&self) -> f64 {
        let next = self.0.get() + 1.0;
        self.0.set(next);
        next
    }
}

/// Inspect actual production paint lookups through its provider interface.
/// No observer is compiled into tile painting or resource discovery.
fn assert_required_paint_keys(state: &RenderState) {
    struct CheckingLayouts<'a> {
        state: &'a RenderState,
        checked: Cell<usize>,
    }
    impl TextLayoutProvider for CheckingLayouts<'_> {
        fn layout(&self, node: u32) -> Option<&CachedText> {
            self.state.text_layout.get(&node)
        }
        fn layout_override(&self, node: u32, key: OccurrenceTextLayoutKey) -> Option<&CachedText> {
            let paragraph = self.state.text_override_layout.get(&(node, key));
            if paragraph.is_some() || !matches!(key.source, OccurrenceTextSource::Base { .. }) {
                assert!(
                    self.state
                        .resource_needs
                        .text
                        .required
                        .values()
                        .any(|keys| keys.contains(&(node, key))),
                    "actual paint key missing from current resource owner: {node} {key:?}"
                );
                assert!(
                    paragraph.is_some(),
                    "successful key fixture must be materialized"
                );
                self.checked.set(self.checked.get() + 1);
            }
            paragraph
        }
    }
    let layouts = CheckingLayouts {
        state,
        checked: Cell::new(0),
    };
    let mut surface = skia_safe::surfaces::raster_n32_premul((128, 128)).unwrap();
    for root in state.resource_needs.text.required.keys() {
        let shape = state.pool.get(*root).unwrap();
        crate::render::paint::try_paint_export_roots(
            surface.canvas(),
            &state.pool,
            &state.modifiers,
            &providers::DecodedAssets(&state.assets),
            &crate::render::instances::EmptyInstanceProvider,
            &layouts,
            &crate::render::programs::NoPrograms,
            &[*root],
            &skia_safe::Matrix::translate((-shape.x, -shape.y)),
            1.0,
            skia_safe::Color::WHITE,
        )
        .expect("production paint walk must complete for key fixture");
    }
    assert!(
        layouts.checked.get() > 0,
        "must exercise an actual auxiliary paint request"
    );
}
