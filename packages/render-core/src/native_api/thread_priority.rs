//! The render thread draws what the user is looking at and touching, so it
//! runs at the scheduler's highest class: under CPU contention macOS keeps
//! giving it time, and a looping animation does not drop frames because other
//! work woke up. Apple's guidance for threads driving on-screen rendering.
//! A detached host (agent look, compile checks) presents nothing and keeps its default.

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple {
    /// `QOS_CLASS_USER_INTERACTIVE` from `<sys/qos.h>`.
    const QOS_CLASS_USER_INTERACTIVE: u32 = 0x21;

    extern "C" {
        fn pthread_set_qos_class_self_np(qos_class: u32, relative_priority: i32) -> i32;
    }

    pub(crate) fn mark_render_thread() {
        // SAFETY: sets the calling thread's own QoS; no pointers involved.
        unsafe {
            pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
        }
    }
}

/// Give the calling thread the class of a thread drawing on screen.
pub(crate) fn mark_render_thread() {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    apple::mark_render_thread();
}

#[cfg(all(test, any(target_os = "macos", target_os = "ios")))]
mod tests {
    extern "C" {
        fn qos_class_self() -> u32;
    }

    #[test]
    fn a_render_thread_runs_at_user_interactive() {
        std::thread::spawn(|| {
            super::mark_render_thread();
            // SAFETY: reads the calling thread's own class.
            assert_eq!(unsafe { qos_class_self() }, 0x21);
        })
        .join()
        .unwrap();
    }
}
