use super::{
    SceneWalkBudget, SceneWalkError, SceneWalkEvent, SceneWalkInstanceScope, SceneWalkState,
};
use crate::blood::CallbackHost;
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
    source: &'a dyn ShapeSource,
    visible: &'a mut Visibility<'a>,
}

unsafe extern "C" {
    fn crystal_scene_walk_create() -> u64;
    fn crystal_scene_walk_drop(handle: u64) -> bool;
    fn crystal_scene_walk_next_event(
        handle: u64,
        host: u64,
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

pub(super) struct OwnedWalk(u64);

impl OwnedWalk {
    pub(super) fn new() -> Self {
        // SAFETY: this export has no borrowed arguments.
        let handle = crate::blood::checked(|| unsafe { crystal_scene_walk_create() });
        assert_ne!(handle, 0, "allocate Blood scene walk");
        Self(handle)
    }
}

impl Drop for OwnedWalk {
    fn drop(&mut self) {
        // SAFETY: the unique owner is dropped with no call in flight.
        let ok = crate::blood::checked(|| unsafe { crystal_scene_walk_drop(self.0) });
        assert!(ok, "invalid Blood scene walk handle");
    }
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
        let mut host = CallbackHost::new(WalkHost {
            source,
            visible: &mut is_visible,
        });
        let mut id = 0;
        // SAFETY: Blood reads roots and updates initialized cursor/id outputs.
        // Its callbacks access the separate synchronous host borrow only.
        let status = crate::blood::checked(|| unsafe {
            crystal_scene_walk_next_event(
                self.owned.0,
                std::ptr::from_mut(&mut host) as u64,
                roots.as_ptr(),
                roots.len(),
                &mut cursor,
                &mut id,
            )
        });
        host.finish();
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

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_node(
    state: u64,
    frame: *const WireFrame,
    visible_only: bool,
    follow_variants: bool,
    out: *mut WireNode,
) -> u8 {
    // SAFETY: the synchronous export holds exclusive access to this host.
    let host = unsafe { &mut *(state as *mut CallbackHost<WalkHost<'_>>) };
    host.invoke(|host| {
        // SAFETY: the transient C-layout frame and output do not alias the host.
        let frame = unsafe { &*frame };
        let id = frame.id;
        let Some(shape) = host.source.get(id) else {
            return 1;
        };
        let scope = frame.has_scope.then_some(SceneWalkInstanceScope {
            instance_id: frame.scope_instance,
            variant_root: frame.scope_variant,
        });
        if visible_only && !(host.visible)(id, shape, scope) {
            return 1;
        }
        unsafe {
            out.write(WireNode {
                child_count: host.source.children_of(id).len() as u64,
                has_variant: follow_variants
                    && matches!(shape.kind, Kind::Instance)
                    && shape.instance_variant.is_some(),
            });
        }
        2
    })
}

#[no_mangle]
unsafe extern "C" fn crystal_scene_walk_next_edge(
    state: u64,
    id: u32,
    index: u64,
    schedule_variant: bool,
    follow_variants: bool,
    out: *mut u32,
) -> u8 {
    // SAFETY: the synchronous export holds exclusive access to this host.
    let host = unsafe { &mut *(state as *mut CallbackHost<WalkHost<'_>>) };
    host.invoke(|host| {
        if let Some(&child) = host.source.children_of(id).get(index as usize) {
            // SAFETY: Blood lends a separate scalar out parameter.
            unsafe { out.write(child) };
            return 2;
        }
        if schedule_variant {
            let variant = host.source.get(id).and_then(|shape| {
                (follow_variants && matches!(shape.kind, Kind::Instance))
                    .then_some(shape.instance_variant)
                    .flatten()
            });
            if let Some(variant) = variant {
                // SAFETY: Blood lends a separate scalar out parameter.
                unsafe { out.write(variant) };
                return 3;
            }
        }
        1
    })
}
