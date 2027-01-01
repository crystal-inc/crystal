//! Native storage and canvas operations for retained replay.

use skia_safe::{Canvas, M44};

use super::{PaintPass, Program};
use crate::blood::CallbackHost;

#[repr(C)]
struct NodeFacts {
    end: u64,
    has_children: bool,
    subpixel: bool,
    fallback: bool,
}

#[repr(u8)]
#[derive(Default)]
enum Entered {
    #[default]
    Abort,
    Skip,
    Open,
}

unsafe extern "C" {
    fn crystal_paint_retained_walk(
        host: u64,
        count: u64,
        exits: *mut usize,
        exits_len: usize,
    ) -> bool;
}

struct RetainedReplay<'call, 'scene> {
    program: &'call mut Program,
    canvas: &'call Canvas,
    pass: &'call PaintPass<'scene>,
    delta: (f32, f32),
    viewport_ctm: M44,
}

struct ExitStack<'a> {
    program: &'a mut Program,
    exits: Vec<usize>,
}

impl Drop for ExitStack<'_> {
    fn drop(&mut self) {
        self.exits.clear();
        self.program.exits = std::mem::take(&mut self.exits);
    }
}

pub(super) fn paint(program: &mut Program, canvas: &Canvas, pass: &PaintPass, delta: (f32, f32)) {
    let count = program.nodes.len();
    // Compilation has reserved this capacity. Lend the stack to Blood
    // separately so its mutable slice cannot alias any callback borrow.
    let exits = std::mem::take(&mut program.exits);
    let mut stack = ExitStack { program, exits };
    stack.exits.resize(count, 0);
    let mut host = CallbackHost::new(RetainedReplay {
        program: stack.program,
        canvas,
        pass,
        delta,
        viewport_ctm: canvas.local_to_device(),
    });
    // SAFETY: the live host and scratch slice are exclusively lent for this synchronous call.
    let completed = crate::blood::checked(|| unsafe {
        crystal_paint_retained_walk(
            std::ptr::from_mut(&mut host) as u64,
            count as u64,
            stack.exits.as_mut_ptr(),
            stack.exits.len(),
        )
    });
    host.finish();
    assert!(
        completed,
        "Blood retained walk aborted without a host panic"
    );
}

fn invoke<T: Default>(handle: u64, f: impl FnOnce(&mut RetainedReplay<'_, '_>) -> T) -> T {
    // SAFETY: the export only borrows its live host through these callbacks.
    let host = unsafe { &mut *(handle as *mut CallbackHost<RetainedReplay<'_, '_>>) };
    host.invoke(f)
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_retained_node(handle: u64, index: u64, output: &mut NodeFacts) -> bool {
    invoke(handle, |host| {
        let node = &host.program.nodes[index as usize];
        *output = NodeFacts {
            end: node.end as u64,
            has_children: node.has_children,
            subpixel: node.subpixel,
            fallback: node.fallback,
        };
        true
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_retained_enter(handle: u64, index: u64) -> u8 {
    invoke(handle, |host| {
        if host.program.enter_node(
            host.canvas,
            host.pass,
            index as usize,
            host.delta,
            &host.viewport_ctm,
        ) {
            Entered::Open
        } else {
            Entered::Skip
        }
    }) as u8
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_retained_fallback(handle: u64, index: u64) -> bool {
    invoke(handle, |host| {
        host.program
            .paint_fallback(host.canvas, host.pass, index as usize, &host.viewport_ctm);
        true
    })
}

#[unsafe(no_mangle)]
extern "C" fn crystal_paint_retained_exit(handle: u64, index: u64) -> bool {
    invoke(handle, |host| {
        host.program
            .exit_node(host.canvas, host.pass, index as usize);
        true
    })
}
