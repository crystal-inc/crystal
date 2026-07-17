//! Hand-written FFI bindings for the subset of **libxpc** the host embedding uses.
//!
//! libxpc ships inside `libSystem` (linked by default), so no `#[link]` is needed.
//! Objects are opaque `xpc_object_t` pointers; owned objects (e.g. a dictionary we
//! create, or a reply) are `+1` and must be released — [`Xpc`] is the RAII owner.
//! Objects delivered TO a handler (events, messages) are borrowed — never released.
//!
//! The three block-typed entry points (`xpc_main`, `xpc_connection_set_event_handler`,
//! `xpc_connection_send_message_with_reply`) take blocks; `block2` supplies them from Rust.
#![allow(non_camel_case_types)]

use std::ffi::{c_char, c_int, c_void};
use std::ptr::NonNull;

use block2::Block;

/// An XPC object (dictionary, data, connection error, …) — opaque pointer.
pub type xpc_object_t = *mut c_void;
/// An XPC connection — opaque pointer.
pub type xpc_connection_t = *mut c_void;
/// An XPC type descriptor, as returned by [`xpc_get_type`].
pub type xpc_type_t = *const c_void;

// SAFETY: these are the C signatures from `<xpc/xpc.h>`, resolved from libSystem.
unsafe extern "C" {
    /// XPCService entry point. Runs the dispatch main loop and never returns; the
    /// block is invoked once per incoming peer connection.
    pub fn xpc_main(handler: &Block<dyn Fn(xpc_connection_t)>) -> !;

    pub fn xpc_connection_create(name: *const c_char, targetq: *mut c_void) -> xpc_connection_t;
    /// Pin the peer's code signature (macOS 12+). Returns 0 on success.
    pub fn xpc_connection_set_peer_code_signing_requirement(
        connection: xpc_connection_t,
        requirement: *const c_char,
    ) -> c_int;
    pub fn xpc_connection_set_event_handler(
        connection: xpc_connection_t,
        handler: &Block<dyn Fn(xpc_object_t)>,
    );
    pub fn xpc_connection_resume(connection: xpc_connection_t);
    pub fn xpc_connection_cancel(connection: xpc_connection_t);
    pub fn xpc_connection_send_message(connection: xpc_connection_t, message: xpc_object_t);
    pub fn xpc_connection_send_message_with_reply(
        connection: xpc_connection_t,
        message: xpc_object_t,
        replyq: *mut c_void,
        handler: &Block<dyn Fn(xpc_object_t)>,
    );

    pub fn xpc_dictionary_create(
        keys: *const *const c_char,
        values: *const xpc_object_t,
        count: usize,
    ) -> xpc_object_t;
    pub fn xpc_dictionary_create_reply(original: xpc_object_t) -> xpc_object_t;
    pub fn xpc_dictionary_get_remote_connection(dictionary: xpc_object_t) -> xpc_connection_t;
    pub fn xpc_dictionary_set_data(
        dictionary: xpc_object_t,
        key: *const c_char,
        bytes: *const c_void,
        length: usize,
    );
    pub fn xpc_dictionary_get_data(
        dictionary: xpc_object_t,
        key: *const c_char,
        length: *mut usize,
    ) -> *const c_void;
    pub fn xpc_dictionary_set_int64(dictionary: xpc_object_t, key: *const c_char, value: i64);
    pub fn xpc_dictionary_get_int64(dictionary: xpc_object_t, key: *const c_char) -> i64;
    pub fn xpc_dictionary_set_bool(dictionary: xpc_object_t, key: *const c_char, value: bool);
    pub fn xpc_dictionary_get_bool(dictionary: xpc_object_t, key: *const c_char) -> bool;

    pub fn xpc_get_type(object: xpc_object_t) -> xpc_type_t;
    pub fn xpc_retain(object: xpc_object_t) -> xpc_object_t;
    pub fn xpc_release(object: xpc_object_t);

    /// A global concurrent dispatch queue (`identifier = 0`, `flags = 0` → default
    /// priority) — the queue the client's async reply handler runs on.
    pub fn dispatch_get_global_queue(identifier: isize, flags: usize) -> *mut c_void;

    // The error TYPE sentinel: `XPC_TYPE_ERROR` is the ADDRESS of this global.
    // Any delivered object of this type is a connection error (interrupted or
    // invalidated) — both terminal for us, so we don't distinguish the specific
    // `XPC_ERROR_CONNECTION_*` values.
    static _xpc_type_error: c_void;
}

/// `XPC_TYPE_ERROR` — the type of a delivered connection-error object.
///
/// Address-of an extern static (never dereferenced), so no `unsafe` is required.
#[inline]
pub fn xpc_type_error() -> xpc_type_t {
    &raw const _xpc_type_error as xpc_type_t
}

/// Owns a `+1` XPC object and releases it on drop. Use for objects WE create
/// (`xpc_dictionary_create`, `xpc_dictionary_create_reply`). Never wrap a borrowed
/// event/message delivered to a handler.
pub struct Xpc(NonNull<c_void>);

impl Xpc {
    /// Adopt an owned (`+1`) object. Returns `None` for a null pointer (allocation
    /// failure).
    ///
    /// # Safety
    /// `object` must be an owned reference the caller is transferring in.
    #[inline]
    pub unsafe fn from_owned(object: xpc_object_t) -> Option<Self> {
        NonNull::new(object).map(Self)
    }

    #[inline]
    pub fn as_ptr(&self) -> xpc_object_t {
        self.0.as_ptr()
    }
}

impl Drop for Xpc {
    fn drop(&mut self) {
        // SAFETY: `Xpc` only ever holds an owned reference; released exactly once.
        unsafe { xpc_release(self.0.as_ptr()) };
    }
}

// SAFETY: libxpc objects are internally thread-safe and reference-counted; moving
// an owned handle to another thread (the client stores a reply captured on an xpc
// queue and reads it on the caller) and releasing it there is sound.
unsafe impl Send for Xpc {}
