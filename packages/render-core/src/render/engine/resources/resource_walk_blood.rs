use super::{
    EffectiveOccurrenceResourceStep, EffectiveOccurrenceResourceWalk, Kind, Modifiers,
    SceneWalkError, ShapeSource,
};
use crate::blood::checked;

#[derive(Default)]
#[repr(C)]
struct Entered {
    children: u64,
    variant: u32,
    has_variant: bool,
}

unsafe extern "C" {
    fn crystal_res_walk_new(indexed: bool) -> u64;
    fn crystal_res_walk_drop(cursor: u64);
    fn crystal_res_walk_seed(cursor: u64, owner: u32, variant: u32);
    fn crystal_res_walk_advance(cursor: u64, host: u64, roots: *const u32, len: usize) -> u8;
}

pub(super) struct Cursor(u64);

impl Cursor {
    pub(super) fn new(indexed: bool) -> Self {
        Self(checked(|| unsafe { crystal_res_walk_new(indexed) }))
    }

    pub(super) fn seed(&mut self, owner: u32, variant: u32) {
        checked(|| unsafe { crystal_res_walk_seed(self.0, owner, variant) });
    }
}

impl Drop for Cursor {
    fn drop(&mut self) {
        checked(|| unsafe { crystal_res_walk_drop(self.0) });
    }
}

struct Host<'call, 'scene> {
    walk: &'call mut EffectiveOccurrenceResourceWalk,
    source: &'scene dyn ShapeSource,
    modifiers: Option<&'call Modifiers>,
    result: Option<Result<EffectiveOccurrenceResourceStep<'scene>, SceneWalkError>>,
}

impl Host<'_, '_> {
    fn release(&mut self, count: u64) {
        let held = self.walk.stack.len();
        let released = usize::try_from(count).expect("native resource stack size");
        self.walk
            .stack
            .truncate(held.checked_sub(released).expect("active resource frames"));
    }
}

pub(super) fn advance<'a>(
    walk: &mut EffectiveOccurrenceResourceWalk,
    source: &'a dyn ShapeSource,
    roots: &[u32],
    modifiers: Option<&Modifiers>,
) -> Result<EffectiveOccurrenceResourceStep<'a>, SceneWalkError> {
    let cursor = walk.cursor.0;
    let host = Host {
        walk,
        source,
        modifiers,
        result: None,
    };
    let (host, status) = super::super::resources::discovery_host::lend(host, |handle| {
        checked(|| unsafe {
            crystal_res_walk_advance(cursor, handle as u64, roots.as_ptr(), roots.len())
        })
    });
    match status {
        0 => Ok(EffectiveOccurrenceResourceStep::Complete),
        1 => host.result.expect("resource inspection result"),
        2 => Err(SceneWalkError::Cycle),
        _ => unreachable!("invalid resource walk status {status}"),
    }
}

fn invoke<T>(handle: u64, callback: impl FnOnce(&mut Host<'_, '_>) -> T) -> Option<T> {
    // SAFETY: the export invokes its own lent host synchronously.
    unsafe { super::super::resources::discovery_host::invoke(handle as usize, callback) }
}

#[unsafe(no_mangle)]
extern "C" fn crystal_res_walk_root(handle: u64, root: u32, restart: bool, released: u64) -> bool {
    invoke(handle, |host| {
        host.release(released);
        host.walk
            .start_root(host.source, root, host.modifiers, restart);
    })
    .is_some()
}

#[unsafe(no_mangle)]
extern "C" fn crystal_res_walk_enter(
    handle: u64,
    root_id: u32,
    variant_root: bool,
    out: &mut Entered,
) -> u8 {
    invoke(handle, |host| {
        let depth = host.walk.stack.len();
        let result = host
            .walk
            .enter_frame(host.source, root_id, variant_root, host.modifiers);
        let status = if let Ok(EffectiveOccurrenceResourceStep::Node(node)) = &result {
            let frame = host.walk.stack.last().expect("entered resource frame");
            let instance = host
                .source
                .get(node.source_id)
                .is_some_and(|shape| matches!(shape.kind, Kind::Instance));
            *out = Entered {
                children: if host.walk.indexed_roots && depth == 1 && !instance {
                    0
                } else {
                    host.source.children_of(node.source_id).len() as u64
                },
                variant: frame.variant.unwrap_or_default(),
                has_variant: instance && frame.variant.is_some(),
            };
            3
        } else if depth > host.walk.stack.len() {
            2
        } else {
            1
        };
        host.result = Some(result);
        status
    })
    .unwrap_or(1)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_res_walk_child(handle: u64, index: u64, released: u64, id: &mut u32) -> bool {
    invoke(handle, |host| {
        host.release(released);
        let frame = host.walk.stack.last().expect("parent resource frame");
        let index = usize::try_from(index).expect("native resource child index");
        let Some(&child) = host.source.children_of(frame.id).get(index) else {
            return false;
        };
        let (scope, world) = (frame.scope.clone(), frame.world);
        host.walk.push(child, scope, world);
        *id = child;
        true
    })
    .unwrap_or(false)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_res_walk_variant(handle: u64, variant: u32, released: u64) -> u8 {
    invoke(handle, |host| {
        host.release(released);
        let frame = host.walk.stack.last().expect("instance resource frame");
        if !host
            .source
            .get(frame.id)
            .is_some_and(|shape| matches!(shape.kind, Kind::Instance))
        {
            return 2;
        }
        match host.walk.push_variant(host.source, variant, host.modifiers) {
            Ok(true) => 1,
            Ok(false) => {
                host.result = Some(Ok(EffectiveOccurrenceResourceStep::Inspected));
                0
            }
            Err(error) => {
                host.result = Some(Err(error));
                0
            }
        }
    })
    .unwrap_or(0)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_res_walk_release(handle: u64, released: u64) {
    invoke(handle, |host| host.release(released));
}
