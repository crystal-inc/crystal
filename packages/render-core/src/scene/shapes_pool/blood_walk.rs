use super::{
    SceneWalkBudget, SceneWalkError, SceneWalkEvent, SceneWalkInstanceScope, SceneWalkState,
};
use crate::scene::{shape::Shape, shapes_pool::ShapeSource, Kind};

#[derive(Default)]
#[repr(C)]
struct WireFrame {
    next_child: u64,
    id: u32,
    scope_instance: u32,
    scope_variant: u32,
    has_scope: bool,
    entered: bool,
    variant_scheduled: bool,
}

#[repr(C)]
struct WireCursor {
    next_root: u64,
    remaining: u64,
    visits: u64,
    follow_variants: bool,
    visible_only: bool,
}

#[repr(C)]
struct WireNode {
    child_count: u64,
    has_variant: bool,
}

type Visibility<'a> = dyn FnMut(u32, &Shape, Option<SceneWalkInstanceScope>) -> bool + 'a;

struct WalkHost<'a> {
    walk: &'a mut SceneWalkState,
    source: &'a dyn ShapeSource,
    visible: &'a mut Visibility<'a>,
}

unsafe extern "C" {
    fn crystal_scene_walk_next_event(
        state: u64,
        roots: *const u32,
        root_count: usize,
        cursor: *mut WireCursor,
        id: *mut u32,
    ) -> u8;
    fn crystal_scene_walk_charge(
        pending: u64,
        fanout: u64,
        remaining: *mut u64,
        visits: *mut u64,
    ) -> bool;
}

impl SceneWalkBudget {
    pub fn enter_with_pending(
        &mut self,
        pending: usize,
        fanout: usize,
    ) -> Result<(), SceneWalkError> {
        let mut remaining = self.remaining as u64;
        let mut visits = self.visits as u64;
        // SAFETY: the two separate initialized scalar outputs live through the call.
        let accepted = crate::blood::checked(|| unsafe {
            crystal_scene_walk_charge(pending as u64, fanout as u64, &mut remaining, &mut visits)
        });
        if !accepted {
            return Err(SceneWalkError::Limit);
        }
        self.remaining = remaining as usize;
        self.visits = visits as usize;
        Ok(())
    }
}

impl SceneWalkState {
    pub fn next_event_with_visibility(
        &mut self,
        source: &dyn ShapeSource,
        roots: &[u32],
        mut is_visible: impl FnMut(u32, &Shape, Option<SceneWalkInstanceScope>) -> bool,
    ) -> Result<Option<SceneWalkEvent>, SceneWalkError> {
        let mut cursor = WireCursor {
            next_root: self.next_root as u64,
            remaining: self.budget.remaining as u64,
            visits: self.budget.visits as u64,
            follow_variants: self.options.follow_instance_variants,
            visible_only: self.options.visible_only,
        };
        let mut host = WalkHost {
            walk: self,
            source,
            visible: &mut is_visible,
        };
        let mut id = 0;
        // SAFETY: Blood reads roots and updates initialized cursor/id outputs.
        // Its callbacks access the separate synchronous host borrow only.
        let status = crate::blood::checked(|| unsafe {
            crystal_scene_walk_next_event(
                &mut host as *mut WalkHost<'_> as u64,
                roots.as_ptr(),
                roots.len(),
                &mut cursor,
                &mut id,
            )
        });
        self.next_root = cursor.next_root as usize;
        self.budget.remaining = cursor.remaining as usize;
        self.budget.visits = cursor.visits as usize;
        match status {
            0 => Ok(None),
            1 => Ok(Some(SceneWalkEvent::Enter(id))),
            2 => Ok(Some(SceneWalkEvent::Exit(id))),
            3 => Err(SceneWalkError::Limit),
            4 => Err(SceneWalkError::Cycle),
            status => unreachable!("unknown Blood scene walk status {status}"),
        }
    }
}

impl WalkHost<'_> {
    /// Recover the host view during a synchronous call from the Blood walker.
    /// No handle may escape the invocation of `crystal_scene_walk_next_event`.
    unsafe fn from_handle<'a>(handle: u64) -> &'a mut WalkHost<'a> {
        // SAFETY: the caller holds the originating exclusive stack borrow.
        unsafe { &mut *(handle as *mut WalkHost<'a>) }
    }
}

fn encode_id(id: u32) -> u64 {
    (1 << 32) | u64::from(id)
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_top(state: u64, out: *mut WireFrame) -> bool {
    // SAFETY: the call provides the live host and a separate C-layout output.
    let host = unsafe { WalkHost::from_handle(state) };
    let Some(frame) = host.walk.stack.last() else {
        return false;
    };
    let scope = frame.instance_scope;
    unsafe {
        out.write(WireFrame {
            next_child: frame.next_child as u64,
            id: frame.id,
            scope_instance: scope.map_or(0, |scope| scope.instance_id),
            scope_variant: scope.map_or(0, |scope| scope.variant_root),
            has_scope: scope.is_some(),
            entered: frame.entered,
            variant_scheduled: frame.variant_scheduled,
        });
    }
    true
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_push(
    state: u64,
    id: u32,
    has_scope: bool,
    scope_instance: u32,
    scope_variant: u32,
) {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    let scope = has_scope.then_some(SceneWalkInstanceScope {
        instance_id: scope_instance,
        variant_root: scope_variant,
    });
    host.walk.push(id, scope);
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_pop(state: u64) {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    host.walk.stack.pop();
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_node(
    state: u64,
    frame: *const WireFrame,
    visible_only: bool,
    follow_variants: bool,
    out: *mut WireNode,
) -> bool {
    // SAFETY: the transient C-layout frame and output do not alias the live host.
    let (host, frame) = unsafe { (WalkHost::from_handle(state), &*frame) };
    let id = frame.id;
    let Some(shape) = host.source.get(id) else {
        return false;
    };
    let scope = frame.has_scope.then_some(SceneWalkInstanceScope {
        instance_id: frame.scope_instance,
        variant_root: frame.scope_variant,
    });
    if visible_only && !(host.visible)(id, shape, scope) {
        return false;
    }
    unsafe {
        out.write(WireNode {
            child_count: host.source.children_of(id).len() as u64,
            has_variant: follow_variants
                && matches!(shape.kind, Kind::Instance)
                && shape.instance_variant.is_some(),
        });
    }
    true
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_seen(state: u64, id: u32) -> u8 {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    if host.walk.active.contains(&id) {
        1
    } else if host.walk.complete.contains(&id) {
        2
    } else {
        0
    }
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_enter(state: u64, id: u32) {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    host.walk.active.insert(id);
    host.walk
        .stack
        .last_mut()
        .expect("entered walk frame")
        .entered = true;
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_child(state: u64, id: u32, index: u64) -> u64 {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    host.source
        .children_of(id)
        .get(index as usize)
        .copied()
        .map_or(0, encode_id)
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_advance_child(state: u64) {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    host.walk
        .stack
        .last_mut()
        .expect("parent walk frame")
        .next_child += 1;
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_schedule_variant(
    state: u64,
    id: u32,
    follow_variants: bool,
) -> u64 {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    host.walk
        .stack
        .last_mut()
        .expect("variant host frame")
        .variant_scheduled = true;
    host.source
        .get(id)
        .and_then(|shape| {
            (follow_variants && matches!(shape.kind, Kind::Instance))
                .then_some(shape.instance_variant)
                .flatten()
        })
        .map_or(0, encode_id)
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_exit(state: u64, id: u32) {
    // SAFETY: this callback holds the live host exclusively.
    let host = unsafe { WalkHost::from_handle(state) };
    host.walk.stack.pop();
    host.walk.active.remove(&id);
    host.walk.complete.insert(id);
}
