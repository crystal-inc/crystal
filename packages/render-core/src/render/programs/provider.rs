//! What the paint walk asks about programs: [`ProgramProvider`], handed to every
//! paint like the image and text providers. [`LivePrograms`] answers from the
//! frame's [`ProgramStore`]; [`NoPrograms`] draws no program anywhere.

use std::cell::RefCell;
use std::collections::HashMap;

use skia_safe::{Canvas, Image, ImageInfo, Matrix, Shader, Surface};

use super::{BuiltinInputs, ProgramStore};
use crate::scene::paint_data::ProgramUse;

/// The per-frame inputs every program reads, in WORLD space. The paint walk
/// maps the pointer into each node's local space.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ProgramFrame {
    pub time_s: f32,
    pub pointer_world: Option<[f32; 2]>,
    pub prev_pointer_world: Option<[f32; 2]>,
    pub pressed: bool,
    /// Advances once per rendered frame; a stateful fill steps once per value.
    pub frame: u64,
    /// The frame is held still: a stateful fill draws its FIRST frame on its
    /// own buffers (as an export does) instead of stepping a live state.
    pub frozen: bool,
}

impl ProgramFrame {
    /// The built-ins for a node drawn through `world` (local → world) of size
    /// `size`, rasterized at `factor` device pixels per world unit of the
    /// surface being drawn; `pixelScale` is that raster density in the node.
    pub fn builtins(&self, world: &Matrix, size: [f32; 2], factor: f32) -> BuiltinInputs {
        let inverse = world.invert();
        let local = |p: Option<[f32; 2]>| {
            let p = p?;
            let m = inverse.as_ref()?;
            let q = m.map_point((p[0], p[1]));
            Some([q.x, q.y])
        };
        BuiltinInputs {
            time_s: self.time_s,
            size,
            pointer: local(self.pointer_world),
            prev_pointer: local(self.prev_pointer_world),
            pressed: self.pressed,
            pixel_scale: factor * linear_scale(world),
        }
    }
}

/// The area scale of `m`'s linear part as a length factor: a node turned or
/// sheared keeps its pixel density, a scaled one changes it.
#[cfg(not(feature = "blood"))]
fn linear_scale(m: &Matrix) -> f32 {
    let det = m.scale_x() * m.scale_y() - m.skew_x() * m.skew_y();
    let s = det.abs().sqrt();
    if s.is_finite() {
        s
    } else {
        1.0
    }
}

#[cfg(feature = "blood")]
fn linear_scale(m: &Matrix) -> f32 {
    super::blood_runtime::linear_scale(m.scale_x(), m.scale_y(), m.skew_x(), m.skew_y())
}

/// One program fill the walk is about to draw.
pub struct ProgramFillUse<'a> {
    pub node_id: u32,
    pub wire_id: u32,
    pub knobs: &'a [f32],
    /// The node's local box.
    pub size: [f32; 2],
    /// Local → world for the node (the walk's world matrix).
    pub world: &'a Matrix,
    /// World → device factor of the surface being drawn (the tile's bake
    /// factor, a snapshot's bake factor). `pixelScale` is this times the
    /// node's world scale: the raster density the shader actually lands at.
    pub factor: f32,
}

/// A node's subtree baked for its program effects: the image covers what the
/// node paints, from node-local `origin`, at `density` image pixels per
/// node-local unit.
#[derive(Clone)]
pub struct EffectContent {
    pub image: Image,
    pub density: f32,
    pub origin: [f32; 2],
    pub(crate) contains_component_set_outline: bool,
}

/// The program effects of one node about to be drawn, in stack order.
pub struct ProgramEffectUse<'a> {
    pub node_id: u32,
    pub uses: &'a [&'a ProgramUse],
    /// The node's local box.
    pub size: [f32; 2],
    /// Local → world for the node.
    pub world: &'a Matrix,
    /// Device pixels per node-local unit of the surface the output lands on.
    pub pixel_scale: f32,
}

/// One occurrence of a program-effect node: the node, the occurrence drawing
/// it (an instance's override lens, 0 for none) and its world placement.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct EffectOccurrence {
    pub node_id: u32,
    pub occurrence: u64,
    pub world: [u32; 9],
    /// Screen-only animation inputs have an independent lifetime from authored content.
    pub(crate) revealed: bool,
    /// An instance and an authored node at the same transform bake distinct
    /// inputs when only one of them paints Component Set wrappers.
    pub(crate) paint_component_set_outlines: bool,
}

impl EffectOccurrence {
    pub fn new(node_id: u32, occurrence: u64, world: &Matrix) -> Self {
        let mut bits = [0u32; 9];
        for (i, slot) in bits.iter_mut().enumerate() {
            *slot = world[i].to_bits();
        }
        Self {
            node_id,
            occurrence,
            world: bits,
            revealed: false,
            paint_component_set_outlines: false,
        }
    }
}

/// What one on-demand bake shows: an occurrence's CONTENT, at the raster
/// density it is drawn at. `epoch` is the scene's re-projection count (any
/// content change moves it) and `frame` the logical frame for content that
/// changes on its own (a live program inside it), else 0, so a live EFFECT
/// over static content keeps its bake from frame to frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct EffectBakeKey {
    pub occurrence: EffectOccurrence,
    pub pixel_scale: u32,
    pub epoch: u64,
    pub frame: u64,
}

/// Content bakes made on demand for occurrences the frame pre-pass does not
/// bake (component-instance occurrences, mostly), kept across renders: a bake
/// stays valid for as long as its key does, and the newest bake of each
/// occurrence is kept as the stand-in drawn while a fresher one waits for
/// budget. Bounded by [`MAX_OCCURRENCE_BAKE_BYTES`] with least-recently-used
/// eviction that never drops a bake used in the current render (a tile with
/// several large occurrences converges render by render instead of evicting
/// its own earlier bakes).
#[derive(Default)]
pub struct OccurrenceBakes {
    entries: HashMap<EffectOccurrence, OccurrenceEntry>,
    revealed: HashMap<EffectOccurrence, OccurrenceEntry>,
    bytes: usize,
    epoch: u64,
    render: u64,
    /// On-demand bakes admitted in the current render, and their bytes: ONE
    /// budget for every paint of the render that shares this store (frame
    /// pre-pass, variant snapshots, tiles, direct scene, release raster).
    spent: (u32, usize),
}

struct OccurrenceEntry {
    key: EffectBakeKey,
    content: EffectContent,
    bytes: usize,
    last_used: u64,
}

/// Most bytes [`OccurrenceBakes`] holds beyond what the current render uses.
pub const MAX_OCCURRENCE_BAKE_BYTES: usize = 256 << 20;

impl OccurrenceBakes {
    /// Open a render at scene re-projection count `epoch`: bakes used from
    /// here on are this render's.
    pub fn begin_render(&mut self, epoch: u64) {
        self.render = self.render.wrapping_add(1);
        self.epoch = epoch;
        self.spent = (0, 0);
    }

    /// Whether one more on-demand bake of `bytes` fits the current render's
    /// budget (counted when it does).
    #[cfg(not(feature = "blood"))]
    fn admit(&mut self, bytes: usize) -> bool {
        let (count, spent) = self.spent;
        let admitted = count < super::MAX_ON_DEMAND_EFFECT_BAKES
            && spent.saturating_add(bytes) <= super::MAX_ON_DEMAND_EFFECT_BAKE_BYTES;
        if admitted {
            self.spent = (count + 1, spent.saturating_add(bytes));
        }
        admitted
    }

    #[cfg(feature = "blood")]
    fn admit(&mut self, bytes: usize) -> bool {
        super::blood_runtime::admit_bake(
            &mut self.spent,
            bytes,
            super::MAX_ON_DEMAND_EFFECT_BAKES,
            super::MAX_ON_DEMAND_EFFECT_BAKE_BYTES,
        )
    }

    /// The scene re-projection count of the current render.
    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.revealed.clear();
        self.bytes = 0;
    }

    /// A new reveal state invalidates only the images that sampled it.
    pub(crate) fn discard_revealed(&mut self) {
        for (_, entry) in self.revealed.drain() {
            self.bytes -= entry.bytes;
        }
    }

    fn entries_for(
        &mut self,
        occurrence: &EffectOccurrence,
    ) -> &mut HashMap<EffectOccurrence, OccurrenceEntry> {
        if occurrence.revealed {
            &mut self.revealed
        } else {
            &mut self.entries
        }
    }

    /// Bytes held (for the VRAM report).
    pub fn byte_usage(&self) -> usize {
        self.bytes
    }

    /// Drop every bake the current render has not used; the bytes freed.
    pub fn evict_unused(&mut self) -> usize {
        let render = self.render;
        let before = self.bytes;
        for entries in [&mut self.entries, &mut self.revealed] {
            entries.retain(|_, entry| {
                if entry.last_used == render {
                    return true;
                }
                self.bytes -= entry.bytes;
                false
            });
        }
        before - self.bytes
    }

    fn remove(&mut self, occurrence: &EffectOccurrence) {
        if let Some(old) = self.entries_for(occurrence).remove(occurrence) {
            self.bytes -= old.bytes;
        }
    }

    fn get(&mut self, key: &EffectBakeKey) -> Option<EffectContent> {
        let render = self.render;
        let entry = self.entries_for(&key.occurrence).get_mut(&key.occurrence)?;
        if entry.key != *key {
            return None;
        }
        entry.last_used = render;
        Some(entry.content.clone())
    }

    /// The newest bake of the occurrence, including a prior content revision.
    fn latest(&mut self, occurrence: &EffectOccurrence) -> Option<EffectContent> {
        let render = self.render;
        let entry = self.entries_for(occurrence).get_mut(occurrence)?;
        entry.last_used = render;
        Some(entry.content.clone())
    }

    fn insert(&mut self, key: EffectBakeKey, content: EffectContent) {
        // A new bake of an occurrence supersedes its previous one.
        self.remove(&key.occurrence);
        let bytes = (content.image.width() as usize) * (content.image.height() as usize) * 4;
        if self.bytes.saturating_add(bytes) > MAX_OCCURRENCE_BAKE_BYTES {
            let render = self.render;
            let mut cold: Vec<(u64, EffectOccurrence)> = self
                .entries
                .iter()
                .chain(self.revealed.iter())
                .filter(|(_, e)| e.last_used != render)
                .map(|(k, e)| (e.last_used, *k))
                .collect();
            cold.sort_by_key(|&(used, _)| used);
            for (_, cold_key) in cold {
                if self.bytes.saturating_add(bytes) <= MAX_OCCURRENCE_BAKE_BYTES {
                    break;
                }
                self.remove(&cold_key);
            }
        }
        self.bytes = self.bytes.saturating_add(bytes);
        let render = self.render;
        self.entries_for(&key.occurrence).insert(
            key.occurrence,
            OccurrenceEntry {
                key,
                content,
                bytes,
                last_used: render,
            },
        );
    }
}

pub trait ProgramProvider {
    /// The node-local shader of a program fill, or `None` to draw nothing (an
    /// unregistered or failed program, a knob count that does not match the
    /// definition). `canvas` is where the fill is drawn; a stateful fill
    /// allocates its buffers compatible with it.
    fn fill_shader(&self, fill: &ProgramFillUse, canvas: &Canvas) -> Option<Shader>;

    /// Record that a program use was refused by the walk (e.g. on text).
    fn refuse(&self, wire_id: u32, message: &str);

    /// How far the usable effects among `uses` may reach outside the box (the
    /// widest declared bleed), or `None` when none of them can draw: the node
    /// is then painted as if it carried none. Unusable uses are diagnosed.
    fn effect_bleed(&self, _uses: &[&ProgramUse]) -> Option<f32> {
        None
    }

    /// Whether every use among `uses` can draw (none is skipped by
    /// [`ProgramProvider::effect_shader`]).
    fn all_effects_usable(&self, _uses: &[&ProgramUse]) -> bool {
        true
    }

    /// The usable effects of `effect`, composed in stack order over `content`
    /// (each one's output is the next one's `content`); `None` when none can
    /// draw.
    fn effect_shader(&self, _effect: &ProgramEffectUse, _content: Shader) -> Option<Shader> {
        None
    }

    /// The subtree of node `node_id` as the frame's pre-pass baked it, when it
    /// did (the canvas occurrence only, never an instance's).
    fn baked_effect_content(&self, _node_id: u32) -> Option<EffectContent> {
        None
    }

    /// A bake made under `key` (this render or an earlier one).
    fn cached_effect_content(&self, _key: &EffectBakeKey) -> Option<EffectContent> {
        None
    }

    /// The newest bake of `occurrence` under any key: a stand-in while a
    /// fresher one waits for budget.
    fn latest_effect_content(&self, _occurrence: &EffectOccurrence) -> Option<EffectContent> {
        None
    }

    /// The scene re-projection count bakes made now are keyed by.
    fn effect_epoch(&self) -> u64 {
        0
    }

    /// The logical frame a bake of node `node_id`'s content is keyed by: the
    /// current one when a live program is drawn inside that content (or in
    /// `override_wires`, the occurrence's override records), else 0.
    fn effect_content_frame(&self, _node_id: u32, _override_wires: &[u32]) -> u64 {
        0
    }

    /// Keep a bake for the rest of this paint.
    fn remember_effect_content(&self, _key: EffectBakeKey, _content: EffectContent) {}

    /// Whether one more on-demand bake of `bytes` fits this paint's budget
    /// (counted when it does).
    fn admit_on_demand_bake(&self, _bytes: usize) -> bool {
        true
    }

    /// An occurrence drawn without its effect for want of budget: its world
    /// region is painted again on a later frame.
    fn defer_effect(&self, _world_region: skia_safe::Rect) {}

    /// Node `node_id` was drawn WITHOUT its program effects: its content could
    /// not be baked at all. A canvas repaints it later; an export must say so.
    fn effect_omitted(&self, _node_id: u32) {}
}

/// Draws no program (tests, and paths that do not render programs yet).
pub struct NoPrograms;

impl ProgramProvider for NoPrograms {
    fn fill_shader(&self, _: &ProgramFillUse, _: &Canvas) -> Option<Shader> {
        None
    }

    fn refuse(&self, _: u32, _: &str) {}
}

/// The frame's programs: the store (mutably borrowed for state steps and
/// diagnostics) and the frame's inputs.
pub struct LivePrograms<'a> {
    store: RefCell<&'a mut ProgramStore>,
    frame: ProgramFrame,
    /// The screen device when the presentation itself uses a CPU tile or a
    /// picture recorder. Its state buffers still belong to the live GPU scene.
    presentation_device: Option<&'a Canvas>,
    /// The presentation draws on CPU tiles: sample the store's CPU copy of
    /// each state, read back once per step.
    raster_states: bool,
    /// What the frame's pre-pass baked, by node id.
    baked: Option<&'a HashMap<u32, EffectContent>>,
    /// Bakes made on demand (instance occurrences, nodes the pre-pass did not
    /// reach), so every tile of one occurrence reuses one: the engine's
    /// cross-render store, or one local to this paint.
    occurrences: Option<&'a RefCell<OccurrenceBakes>>,
    local_occurrences: RefCell<OccurrenceBakes>,
    /// Program-effect nodes whose content draws a live program this logical
    /// frame (their bakes are keyed by the frame).
    live_content: Option<&'a std::collections::HashSet<u32>>,
    /// World regions drawn without their effect for want of budget.
    deferred: RefCell<Vec<skia_safe::Rect>>,
}

impl<'a> LivePrograms<'a> {
    pub fn new(store: &'a mut ProgramStore, frame: ProgramFrame) -> Self {
        Self {
            store: RefCell::new(store),
            frame,
            presentation_device: None,
            raster_states: false,
            baked: None,
            occurrences: None,
            local_occurrences: RefCell::new(OccurrenceBakes::default()),
            live_content: None,
            deferred: RefCell::new(Vec::new()),
        }
    }

    pub(crate) fn with_presentation_device(mut self, screen: &'a Canvas) -> Self {
        self.presentation_device = Some(screen);
        self
    }

    pub(crate) fn with_raster_presentation(mut self, screen: &'a Canvas) -> Self {
        self.raster_states = true;
        self.with_presentation_device(screen)
    }

    /// Keep on-demand bakes in `store` (the caller validates its token).
    pub fn with_occurrence_bakes(mut self, store: &'a RefCell<OccurrenceBakes>) -> Self {
        self.occurrences = Some(store);
        self
    }

    /// Key bakes of these nodes' content by the logical frame.
    pub fn with_live_content(mut self, nodes: &'a std::collections::HashSet<u32>) -> Self {
        self.live_content = Some(nodes);
        self
    }

    fn occurrence_store(&self) -> &RefCell<OccurrenceBakes> {
        self.occurrences.unwrap_or(&self.local_occurrences)
    }

    /// The world regions this paint drew without their effect for want of
    /// on-demand budget; the caller repaints them on a later frame.
    pub fn take_deferred_effect_regions(&self) -> Vec<skia_safe::Rect> {
        std::mem::take(&mut self.deferred.borrow_mut())
    }

    /// Answer `baked_effect_content` from the frame's pre-pass.
    pub fn with_effect_content(mut self, baked: &'a HashMap<u32, EffectContent>) -> Self {
        self.baked = Some(baked);
        self
    }
}

impl ProgramProvider for LivePrograms<'_> {
    fn fill_shader(&self, fill: &ProgramFillUse, canvas: &Canvas) -> Option<Shader> {
        let inputs = self.frame.builtins(fill.world, fill.size, fill.factor);
        let mut store = self.store.borrow_mut();
        if !store.check_usage(fill.wire_id, super::Role::Fill, fill.knobs.len()) {
            return None;
        }
        let state = if !store.has_state_pass(fill.wire_id) {
            None
        } else if self.frame.frozen {
            // Held still: the first frame, computed on fresh buffers, never a
            // live state (which would keep whatever step it had reached).
            let mut alloc = |w: i32, h: i32| allocate_on_device(canvas, w, h);
            Some(store.first_state(fill.wire_id, fill.knobs, &inputs, &mut alloc)?)
        } else if let Some(device) = self
            .presentation_device
            .or_else(|| canvas.recording_context().is_some().then_some(canvas))
        {
            // Advance only the stateful fills the walk reaches. All cells
            // sample the same GPU image for this logical frame.
            let mut alloc = |w: i32, h: i32| allocate_on_device(device, w, h);
            let image = store.step_state(
                fill.node_id,
                fill.wire_id,
                fill.knobs,
                &inputs,
                self.frame.frame,
                &mut alloc,
            )?;
            if self.raster_states {
                store.raster_state(fill.node_id, fill.wire_id, device.direct_context().as_mut())
            } else {
                Some(image)
            }
        } else {
            // A read-only raster or recording (for example a probe) samples
            // existing state without affecting live playback.
            Some(store.current_state(fill.node_id, fill.wire_id, fill.size)?)
        };
        store.fill_shader(fill.wire_id, fill.knobs, &inputs, state.as_ref())
    }

    fn refuse(&self, wire_id: u32, message: &str) {
        self.store.borrow_mut().report(wire_id, message.to_owned());
    }

    fn effect_bleed(&self, uses: &[&ProgramUse]) -> Option<f32> {
        self.store.borrow_mut().usable_effects_bleed(uses)
    }

    fn effect_shader(&self, effect: &ProgramEffectUse, content: Shader) -> Option<Shader> {
        let mut inputs = self.frame.builtins(effect.world, effect.size, 1.0);
        inputs.pixel_scale = effect.pixel_scale;
        self.store
            .borrow()
            .compose_effects(effect.uses, &inputs, content)
    }

    fn baked_effect_content(&self, node_id: u32) -> Option<EffectContent> {
        self.baked?.get(&node_id).cloned()
    }

    fn cached_effect_content(&self, key: &EffectBakeKey) -> Option<EffectContent> {
        self.occurrence_store().borrow_mut().get(key)
    }

    fn latest_effect_content(&self, occurrence: &EffectOccurrence) -> Option<EffectContent> {
        self.occurrence_store().borrow_mut().latest(occurrence)
    }

    fn effect_epoch(&self) -> u64 {
        self.occurrence_store().borrow().epoch()
    }

    fn effect_content_frame(&self, node_id: u32, override_wires: &[u32]) -> u64 {
        let live = self.live_content.is_some_and(|set| set.contains(&node_id)) || {
            let store = self.store.borrow();
            override_wires.iter().any(|&w| store.is_live(w))
        };
        if live {
            self.frame.frame
        } else {
            0
        }
    }

    fn remember_effect_content(&self, key: EffectBakeKey, content: EffectContent) {
        self.occurrence_store().borrow_mut().insert(key, content);
    }

    fn admit_on_demand_bake(&self, bytes: usize) -> bool {
        self.occurrence_store().borrow_mut().admit(bytes)
    }

    fn defer_effect(&self, world_region: skia_safe::Rect) {
        self.deferred.borrow_mut().push(world_region);
    }
}

/// A surface on `canvas`'s own device (the GPU the live tiles draw with).
pub(super) fn allocate_on_device(canvas: &Canvas, w: i32, h: i32) -> Option<Surface> {
    canvas.new_surface(&ImageInfo::new_n32_premul((w, h), None), None)
}

#[cfg(test)]
mod occurrence_tests {
    use super::*;
    use skia_safe::surfaces;

    fn content(side: i32) -> EffectContent {
        let mut surface = surfaces::raster_n32_premul((side, side)).unwrap();
        EffectContent {
            image: surface.image_snapshot(),
            density: 1.0,
            origin: [0.0, 0.0],
            contains_component_set_outline: false,
        }
    }

    fn key(node_id: u32) -> EffectBakeKey {
        EffectBakeKey {
            occurrence: EffectOccurrence::new(node_id, 1, &Matrix::new_identity()),
            pixel_scale: 1.0f32.to_bits(),
            epoch: 0,
            frame: 0,
        }
    }

    #[test]
    fn bakes_used_this_render_survive_the_byte_cap_and_cold_ones_go_first() {
        // 4096² RGBA = 64 MiB: four fill the cap.
        let mut one_render = OccurrenceBakes::default();
        one_render.begin_render(0);
        for id in 0..5 {
            one_render.insert(key(id), content(4096));
        }
        assert_eq!(
            one_render.entries.len(),
            5,
            "all used this render: none evicted"
        );

        // One bake per render, the oldest coldest.
        let mut store = OccurrenceBakes::default();
        for id in 0..5 {
            store.begin_render(0);
            store.insert(key(id), content(4096));
        }
        assert!(store.get(&key(0)).is_none(), "the coldest went first");
        assert!(store.bytes <= MAX_OCCURRENCE_BAKE_BYTES);
        store.begin_render(0);
        assert!(store.get(&key(4)).is_some());
        store.insert(key(5), content(4096));
        assert!(
            store.get(&key(4)).is_some(),
            "the bake this render drew with stays"
        );
        assert!(store.get(&key(1)).is_none(), "the next coldest went");
        // Eviction under VRAM pressure sheds every bake this render did not use.
        assert_eq!(store.evict_unused(), 2 * 4096 * 4096 * 4);
        assert_eq!(store.entries.len(), 2, "this render's two remain");
    }

    #[test]
    fn clearing_reveals_releases_only_their_bytes_for_the_same_occurrence() {
        let mut store = OccurrenceBakes::default();
        let canonical = key(1);
        let mut revealed = canonical;
        revealed.occurrence.revealed = true;
        store.begin_render(0);
        store.insert(canonical, content(4));
        store.insert(revealed, content(8));
        assert_eq!(store.byte_usage(), (4 * 4 + 8 * 8) * 4);
        store.discard_revealed();
        assert_eq!(store.byte_usage(), 4 * 4 * 4);
        assert!(store.get(&canonical).is_some());
        assert!(store.latest(&revealed.occurrence).is_none());
        store.insert(revealed, content(8));
        store.begin_render(1);
        assert!(store.get(&revealed).is_some());
        assert_eq!(store.evict_unused(), 4 * 4 * 4);
        assert!(store.latest(&canonical.occurrence).is_none());
        store.clear();
        assert_eq!(store.byte_usage(), 0);
    }

    #[test]
    fn a_newer_bake_of_an_occurrence_replaces_it_and_stands_in() {
        let mut store = OccurrenceBakes::default();
        store.begin_render(0);
        store.insert(key(1), content(8));
        let fresh = EffectBakeKey { epoch: 1, ..key(1) };
        assert!(store.get(&fresh).is_none());
        assert!(
            store.latest(&fresh.occurrence).is_some(),
            "the old bake stands in"
        );
        store.insert(fresh, content(8));
        assert_eq!(store.entries.len(), 1, "superseded");
        assert_eq!(store.byte_usage(), 8 * 8 * 4);
    }
}
