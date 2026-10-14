//! The capture bridge: the web-capture bundle as a user script in one isolated
//! content world, and a reply-capable message handler reachable ONLY from that
//! world. Page scripts share the DOM with the bundle but never its globals, and
//! `window.webkit.messageHandlers` in the page world stays empty.
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject, ProtocolObject},
    DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_foundation::{NSArray, NSDictionary, NSNull, NSNumber, NSObjectProtocol, NSString};
use objc2_web_kit::{
    WKContentWorld, WKScriptMessage, WKScriptMessageHandlerWithReply, WKUserContentController,
    WKUserScript, WKUserScriptInjectionTime,
};
use std::{cell::RefCell, rc::Rc};

const BUNDLE: &str = include_str!("webCapture.js");
/// The message-handler name the bundle posts to (`protocol.ts`).
const HANDLER: &str = "crystalCapture";
const WORLD: &str = "crystal-capture";

/// A message body nests at most this deep, holds at most this many values, and
/// no string longer than this many bytes. Anything larger is not a bridge
/// message and is refused before it is copied.
const MAX_DEPTH: usize = 8;
const MAX_VALUES: usize = 4096;
const MAX_STRING_BYTES: usize = 64 * 1024;

/// Resolves the page's `postMessage` promise: `(value, error message)`.
pub(super) type Reply = block2::DynBlock<dyn Fn(*mut AnyObject, *mut NSString)>;
type Receiver = Rc<dyn Fn(&WKScriptMessage, &Reply)>;

pub(super) struct HandlerState {
    receiver: RefCell<Option<Receiver>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "CrystalCaptureHandler"]
    #[thread_kind = MainThreadOnly]
    #[ivars = HandlerState]
    pub(super) struct CaptureHandler;

    unsafe impl NSObjectProtocol for CaptureHandler {}

    unsafe impl WKScriptMessageHandlerWithReply for CaptureHandler {
        #[unsafe(method(userContentController:didReceiveScriptMessage:replyHandler:))]
        fn did_receive(
            &self,
            _controller: &WKUserContentController,
            message: &WKScriptMessage,
            reply: &Reply,
        ) {
            // The bundle runs in the main frame only; a subframe has no business here.
            let main_frame = unsafe { message.frameInfo().isMainFrame() };
            let receiver = self.ivars().receiver.borrow().clone();
            match receiver {
                Some(receiver) if main_frame => receiver(message, reply),
                _ => reply_null(reply),
            }
        }
    }
);

impl CaptureHandler {
    /// Answers every message with null until a receiver is attached: the
    /// handler must exist before the web view does, its receiver after.
    pub(super) fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let handler = mtm.alloc::<Self>().set_ivars(HandlerState {
            receiver: RefCell::new(None),
        });
        unsafe { msg_send![super(handler), init] }
    }
    pub(super) fn attach(&self, receiver: impl Fn(&WKScriptMessage, &Reply) + 'static) {
        *self.ivars().receiver.borrow_mut() = Some(Rc::new(receiver));
    }
    /// Later messages are answered with null and reach nobody.
    pub(super) fn detach(&self) {
        self.ivars().receiver.borrow_mut().take();
    }
}

pub(super) fn reply_null(reply: &Reply) {
    reply.call((std::ptr::null_mut(), std::ptr::null_mut()));
}

pub(super) fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    unsafe { WKContentWorld::worldWithName(&NSString::from_str(WORLD), mtm) }
}

/// Install the bundle and the handler on a configuration's controller, before
/// the web view is created. WebKit injects the script once per main-frame
/// document, which the bundle requires: it is not idempotent within a world.
pub(super) fn install(
    mtm: MainThreadMarker,
    controller: &WKUserContentController,
    handler: &CaptureHandler,
) {
    let world = world(mtm);
    unsafe {
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
            mtm.alloc(),
            &NSString::from_str(BUNDLE),
            WKUserScriptInjectionTime::AtDocumentEnd,
            true,
            &world,
        );
        controller.addUserScript(&script);
        controller.addScriptMessageHandlerWithReply_contentWorld_name(
            ProtocolObject::from_ref(handler),
            &world,
            &NSString::from_str(HANDLER),
        );
    }
}

/// The controller retains its handler; removing it breaks that ownership.
pub(super) fn uninstall(mtm: MainThreadMarker, controller: &WKUserContentController) {
    unsafe {
        controller.removeScriptMessageHandlerForName_contentWorld(
            &NSString::from_str(HANDLER),
            &world(mtm),
        );
    }
}

/// Copies a script message body (the Foundation image of a JS value) into JSON,
/// or `None` when it holds anything a bridge message cannot: another object
/// type, non-string keys, or more than the bounds above.
pub(super) fn body_to_json(body: &AnyObject) -> Option<serde_json::Value> {
    let mut budget = MAX_VALUES;
    to_json(body, 0, &mut budget)
}

fn to_json(value: &AnyObject, depth: usize, budget: &mut usize) -> Option<serde_json::Value> {
    use serde_json::Value;
    if depth > MAX_DEPTH {
        return None;
    }
    *budget = budget.checked_sub(1)?;
    if let Some(text) = value.downcast_ref::<NSString>() {
        let text = text.to_string();
        return (text.len() <= MAX_STRING_BYTES).then_some(Value::String(text));
    }
    if let Some(number) = value.downcast_ref::<NSNumber>() {
        // A JS boolean arrives as the CFBoolean singleton class, not a plain number.
        if number.class() == NSNumber::new_bool(true).class() {
            return Some(Value::Bool(number.as_bool()));
        }
        let float = number.as_f64();
        return if float.fract() == 0. && float.abs() < 9_007_199_254_740_992. {
            Some(Value::from(float as i64))
        } else {
            serde_json::Number::from_f64(float).map(Value::Number)
        };
    }
    if value.downcast_ref::<NSNull>().is_some() {
        return Some(Value::Null);
    }
    if let Some(array) = value.downcast_ref::<NSArray>() {
        return array
            .iter()
            .map(|item| to_json(&item, depth + 1, budget))
            .collect::<Option<Vec<_>>>()
            .map(Value::Array);
    }
    if let Some(dictionary) = value.downcast_ref::<NSDictionary>() {
        let mut object = serde_json::Map::new();
        for key in dictionary.keys() {
            let item = dictionary.objectForKey(&key)?;
            let key = key.downcast_ref::<NSString>()?.to_string();
            object.insert(key, to_json(&item, depth + 1, budget)?);
        }
        return Some(Value::Object(object));
    }
    None
}
