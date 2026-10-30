//! Haptic feedback on a Force Touch trackpad.
//!
//! The product asks for what a gesture should feel like. AppKit's public
//! patterns all play the same full-strength click, which makes a tick under
//! continuous scrubbing far too heavy, so feedback goes to the trackpad's
//! actuator through the private `MultitouchSupport` framework, where a light
//! tick and a firm stop are distinct actuations (1 and 6, chosen by feel). When that framework is missing or refuses, AppKit's
//! public `NSHapticFeedbackManager` plays instead.
//!
//! App Store caveat: like the capture session's WebKit SPIs, this is private
//! API; a Mac App Store build would have to fall back to AppKit only.
use std::ffi::{c_void, CStr};
use std::sync::{Mutex, OnceLock};

use objc2_app_kit::{
    NSHapticFeedbackManager, NSHapticFeedbackPattern, NSHapticFeedbackPerformanceTime,
    NSHapticFeedbackPerformer,
};

/// What the product asked for, as both outputs understand it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Feedback {
    /// `MTActuatorActuate` actuation: 1 is the lightest tap, 6 a firm stop.
    actuation: i32,
    pattern: NSHapticFeedbackPattern,
}

fn feedback(name: &str) -> Option<Feedback> {
    let (actuation, pattern) = match name {
        "tick" => (1, NSHapticFeedbackPattern::Generic),
        "detent" => (6, NSHapticFeedbackPattern::Alignment),
        "limit" => (6, NSHapticFeedbackPattern::LevelChange),
        _ => return None,
    };
    Some(Feedback { actuation, pattern })
}

type CreateDefault = unsafe extern "C" fn() -> *mut c_void;
type GetDeviceId = unsafe extern "C" fn(*mut c_void, *mut u64) -> i32;
type ActuatorCreate = unsafe extern "C" fn(u64) -> *mut c_void;
type ActuatorOpen = unsafe extern "C" fn(*mut c_void) -> i32;
type ActuatorActuate = unsafe extern "C" fn(*mut c_void, i32, u32, f32, f32) -> i32;

/// The framework's entry points, resolved once; `None` when it is unavailable.
struct Symbols {
    create_default: CreateDefault,
    get_device_id: GetDeviceId,
    actuator_create: ActuatorCreate,
    actuator_open: ActuatorOpen,
    actuate: ActuatorActuate,
}

fn symbols() -> Option<&'static Symbols> {
    static SYMBOLS: OnceLock<Option<Symbols>> = OnceLock::new();
    SYMBOLS
        .get_or_init(|| {
            const PATH: &CStr =
                c"/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport";
            // SAFETY: a system framework loaded once for the process lifetime;
            // each symbol is transmuted to the signature the framework exports.
            unsafe {
                let handle = libc::dlopen(PATH.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL);
                if handle.is_null() {
                    return None;
                }
                let find = |name: &CStr| {
                    let symbol = libc::dlsym(handle, name.as_ptr());
                    (!symbol.is_null()).then_some(symbol)
                };
                Some(Symbols {
                    create_default: std::mem::transmute::<*mut c_void, CreateDefault>(find(
                        c"MTDeviceCreateDefault",
                    )?),
                    get_device_id: std::mem::transmute::<*mut c_void, GetDeviceId>(find(
                        c"MTDeviceGetDeviceID",
                    )?),
                    actuator_create: std::mem::transmute::<*mut c_void, ActuatorCreate>(find(
                        c"MTActuatorCreateFromDeviceID",
                    )?),
                    actuator_open: std::mem::transmute::<*mut c_void, ActuatorOpen>(find(
                        c"MTActuatorOpen",
                    )?),
                    actuate: std::mem::transmute::<*mut c_void, ActuatorActuate>(find(
                        c"MTActuatorActuate",
                    )?),
                })
            }
        })
        .as_ref()
}

/// The open actuator of the default trackpad. A handle that fails to actuate
/// is dropped so the next feedback opens a fresh one (a trackpad reconnect).
struct Actuator(*mut c_void);
// SAFETY: the handle is only used while holding `ACTUATOR`'s lock.
unsafe impl Send for Actuator {}
static ACTUATOR: Mutex<Option<Actuator>> = Mutex::new(None);

fn open_actuator(symbols: &Symbols) -> Option<Actuator> {
    // SAFETY: framework calls with the arguments its exported functions take.
    unsafe {
        let device = (symbols.create_default)();
        if device.is_null() {
            return None;
        }
        let mut id = 0u64;
        if (symbols.get_device_id)(device, &mut id) != 0 {
            return None;
        }
        let actuator = (symbols.actuator_create)(id);
        if actuator.is_null() || (symbols.actuator_open)(actuator) != 0 {
            return None;
        }
        Some(Actuator(actuator))
    }
}

/// Play `actuation` on the trackpad's actuator; `false` when it could not.
fn actuate(actuation: i32) -> bool {
    let Some(symbols) = symbols() else {
        return false;
    };
    let mut slot = ACTUATOR.lock().unwrap_or_else(|error| error.into_inner());
    if slot.is_none() {
        *slot = open_actuator(symbols);
    }
    let Some(actuator) = slot.as_ref() else {
        return false;
    };
    // SAFETY: an open actuator handle owned by this lock.
    let played = unsafe { (symbols.actuate)(actuator.0, actuation, 0, 0.0, 0.0) } == 0;
    if !played {
        *slot = None;
    }
    played
}

/// Play one feedback now. Fire-and-forget: an unknown name plays nothing.
#[tauri::command]
pub fn perform_haptic(window: tauri::Window, feedback: String) {
    let Some(feedback) = self::feedback(&feedback) else {
        return;
    };
    if actuate(feedback.actuation) {
        return;
    }
    let _ = window.run_on_main_thread(move || {
        NSHapticFeedbackManager::defaultPerformer().performFeedbackPattern_performanceTime(
            feedback.pattern,
            NSHapticFeedbackPerformanceTime::Now,
        );
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plays_a_light_tick_and_firm_stops() {
        assert_eq!(feedback("tick").map(|f| f.actuation), Some(1));
        assert_eq!(feedback("detent").map(|f| f.actuation), Some(6));
        assert_eq!(feedback("limit").map(|f| f.actuation), Some(6));
        assert_eq!(feedback("buzz"), None);
    }

    #[test]
    fn falls_back_to_the_matching_appkit_pattern() {
        assert_eq!(feedback("tick").map(|f| f.pattern), Some(NSHapticFeedbackPattern::Generic));
        assert_eq!(feedback("detent").map(|f| f.pattern), Some(NSHapticFeedbackPattern::Alignment));
        assert_eq!(feedback("limit").map(|f| f.pattern), Some(NSHapticFeedbackPattern::LevelChange));
    }
}
