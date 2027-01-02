#import "native_contract.h"
#import <AppKit/AppKit.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>

typedef struct {
    EditorView view;
    EditorNode selected;
    const EditorNode *rows;
    uintptr_t count, selected_row;
} Snapshot;

extern bool crystal_attach(void *, void *, float, float, float, Snapshot *);
extern void crystal_dispatch(void *, const EditorEvent *, float, uint32_t, double, Snapshot *);
extern bool crystal_full(void *);
extern void crystal_still(void *, const char *);
extern int32_t blood_last_trap_code(void);
extern const char *blood_last_trap_msg(void);

static void checkTrap(void) {
    if (blood_last_trap_code()) {
        fprintf(stderr, "Editor chrome: %s\n", blood_last_trap_msg());
        abort();
    }
}

@interface CanvasRoot : NSView
@end
@implementation CanvasRoot
- (BOOL)isFlipped {
    return YES;
}
@end

@interface EditorOverlay : CanvasRoot <NSWindowDelegate, NSTextFieldDelegate> {
    void *_owner;
    Snapshot _s;
    EditorInsets _panel;
    NSView *_surface;
    CAMetalLayer *_metal;
    NSTextField *_field;
    NSPoint _cursor;
    CGFloat _scroll;
    BOOL _ready, _replay, _space, _down;
    NSInteger _step;
    uint32_t _phase;
    double _started;
}
@property(nonatomic, readonly) BOOL completed;
- (BOOL)attach:(void *)owner replay:(BOOL)replay surface:(NSView *)surface;
@end

@implementation EditorOverlay
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
- (BOOL)acceptsFirstResponder {
    return YES;
}
- (NSRect)canvas {
    return NSMakeRect(_panel.left, _panel.top, self.bounds.size.width - _panel.left - _panel.right,
                      self.bounds.size.height - _panel.top - _panel.bottom);
}
- (EditorView)layoutView {
    EditorView v = _s.view;
    v.width = self.canvas.size.width;
    v.height = self.canvas.size.height;
    return v;
}
- (NSUInteger)visibleRows {
    return MAX(1, floor((self.bounds.size.height - 100) / 28));
}
- (EditorEvent)chrome:(BOOL)draw {
    EditorView v = self.layoutView;
    EditorEvent hit = {0};
    NSUInteger first = MIN(_s.count, (NSUInteger)(_scroll / 28));
    crystal_editor_chrome(draw ? (uintptr_t)(__bridge void *)self : 0, &v, &_s.selected,
                          _s.rows + first, MIN(_s.count - first, 60), _cursor.x, _cursor.y, &hit);
    checkTrap();
    return hit;
}
- (void)drawRect:(NSRect)dirty {
    NSRectFillUsingOperation(dirty, NSCompositingOperationClear);
    if (!_ready)
        return;
    if (_s.selected.id) {
        [NSGraphicsContext saveGraphicsState];
        NSRectClip(self.canvas);
        EditorNode n = _s.selected;
        EditorView v = _s.view;
        NSPoint o = _surface.frame.origin;
        NSRect box = NSMakeRect(o.x + (n.x + v.tx) * v.scale, o.y + (n.y + v.ty) * v.scale,
                                n.w * v.scale, n.h * v.scale);
        NSColor *blue = [NSColor colorWithSRGBRed:0.075 green:0.21 blue:0.77 alpha:1];
        [blue set];
        NSFrameRectWithWidth(box, 1.5);
        NSRect handle = NSMakeRect(NSMaxX(box) - 4, NSMaxY(box) - 4, 8, 8);
        [NSColor.whiteColor setFill];
        NSRectFill(handle);
        [blue set];
        NSFrameRectWithWidth(handle, 1.5);
        [NSGraphicsContext restoreGraphicsState];
    }
    [self chrome:YES];
}
- (void)settleZoom {
    if (!_ready)
        return;
    EditorEvent e = {.kind = 16};
    crystal_dispatch(_owner, &e, self.window.backingScaleFactor, 0, CACurrentMediaTime() * 1000,
                     &_s);
}
- (void)send:(EditorEvent)e at:(double)ms {
    if (!_ready)
        return;
    [NSObject cancelPreviousPerformRequestsWithTarget:self
                                             selector:@selector(settleZoom)
                                               object:nil];
    if (e.kind == 5 || e.kind == 14)
        [self performSelector:@selector(settleZoom) withObject:nil afterDelay:.1];
    EditorView old = _s.view;
    crystal_dispatch(_owner, &e, self.window.backingScaleFactor, _phase, ms, &_s);
    EditorView v = _s.view;
    if (old.selected != v.selected && v.selected) {
        NSInteger first = _scroll / 28, pos = _s.selected_row, visible = self.visibleRows;
        if (pos < first || pos >= first + visible)
            _scroll = MAX(0, pos - visible / 2) * 28;
    }
    if (old.selected || v.selected || e.kind == 11 || old.tool != v.tool || old.undo != v.undo ||
        old.redo != v.redo)
        self.needsDisplay = YES;
    else if (old.scale != v.scale)
        [self setNeedsDisplayInRect:NSMakeRect(self.bounds.size.width - 180, 0, 180, _panel.top)];
}
- (void)command:(EditorEvent)e {
    [self send:e at:CACurrentMediaTime() * 1000];
}
- (void)updateSurface {
    NSSize size = self.bounds.size;
    crystal_editor_insets(size.width, size.height, &_panel);
    checkTrap();
    _surface.frame = _replay ? self.bounds : self.canvas;
    CGFloat dpr = self.window.backingScaleFactor;
    NSSize s = _surface.frame.size;
    _metal.contentsScale = dpr;
    _metal.drawableSize = CGSizeMake(round(dpr * s.width), round(dpr * s.height));
    if (_ready)
        [self command:(EditorEvent){.kind = 11, .dx = s.width, .dy = s.height}];
}
- (void)windowDidResize:(NSNotification *)note {
    [self updateSurface];
}
- (void)windowDidChangeBackingProperties:(NSNotification *)note {
    [self updateSurface];
}
- (void)windowWillClose:(NSNotification *)note {
    _ready = NO;
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    [NSApp stop:nil];
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                        location:NSZeroPoint
                                   modifierFlags:0
                                       timestamp:0
                                    windowNumber:0
                                         context:nil
                                         subtype:0
                                           data1:0
                                           data2:0]
             atStart:NO];
}
- (void)edit:(uint32_t)field {
    if (!_s.selected.id || field < 1 || field > 4)
        return;
    EditorNode n = _s.selected, r = {0};
    EditorView v = self.layoutView;
    crystal_editor_field(&v, field, &r);
    checkTrap();
    float numbers[] = {n.x, n.y, n.w, n.h};
    _field = [[NSTextField alloc] initWithFrame:NSMakeRect(r.x, r.y, r.w, r.h)];
    _field.tag = field;
    _field.stringValue = [NSString stringWithFormat:@"%.6g", numbers[field - 1]];
    _field.font = [NSFont monospacedDigitSystemFontOfSize:12 weight:NSFontWeightMedium];
    _field.alignment = NSTextAlignmentRight;
    _field.delegate = self;
    [self addSubview:_field];
    [_field selectText:nil];
}
- (void)controlTextDidEndEditing:(NSNotification *)note {
    NSTextField *f = _field;
    _field = nil;
    f.delegate = nil;
    NSScanner *scan =
        [NSScanner scannerWithString:[f.stringValue stringByReplacingOccurrencesOfString:@","
                                                                              withString:@"."]];
    float value;
    if ([note.userInfo[@"NSTextMovement"] integerValue] != NSCancelTextMovement &&
        [scan scanFloat:&value] && scan.isAtEnd && isfinite(value))
        [self command:(EditorEvent){.kind = 7, .id = (uint32_t)f.tag, .dx = value}];
    [f removeFromSuperview];
    [self.window makeFirstResponder:self];
}
- (NSPoint)position:(NSEvent *)event {
    NSPoint location = event.window ? event.locationInWindow
                                    : [self.window convertPointFromScreen:event.locationInWindow];
    _cursor = [self convertPoint:location fromView:nil];
    NSPoint o = _surface.frame.origin;
    return NSMakePoint(_cursor.x - o.x, _cursor.y - o.y);
}
- (void)mouseMoved:(NSEvent *)e {
    NSPoint old = _cursor;
    [self position:e];
    if (!NSPointInRect(old, self.canvas) || !NSPointInRect(_cursor, self.canvas))
        self.needsDisplay = YES;
}
- (void)mouseDown:(NSEvent *)event {
    [self.window makeFirstResponder:self];
    NSPoint p = [self position:event];
    if (NSPointInRect(_cursor, self.canvas)) {
        _down = YES;
        [self command:(EditorEvent){.kind = 1, .x = p.x, .y = p.y}];
        return;
    }
    EditorEvent hit = [self chrome:NO];
    if (getenv("CRYSTAL_NATIVE_LOG_INPUT"))
        fprintf(stderr, "chrome x=%.1f y=%.1f command=%u id=%u\n", _cursor.x, _cursor.y, hit.kind,
                hit.id);
    if (!hit.kind)
        return;
    if (hit.kind == 20) {
        [self edit:hit.id];
        return;
    }
    if (hit.kind >= 21 && hit.kind <= 23) {
        hit.x = _s.view.width / 2;
        hit.y = _s.view.height / 2;
        hit.dx = hit.kind == 21 ? .8 : hit.kind == 22 ? 1.25 : 1;
        hit.kind = hit.kind == 23 ? 14 : 5;
    }
    [self command:hit];
}
- (void)mouseDragged:(NSEvent *)event {
    if (!_down)
        return;
    NSPoint p = [self position:event];
    [self command:(EditorEvent){.kind = 2, .x = p.x, .y = p.y}];
}
- (void)mouseUp:(NSEvent *)event {
    if (!_down)
        return;
    _down = NO;
    NSPoint p = [self position:event];
    [self command:(EditorEvent){.kind = 3, .x = p.x, .y = p.y}];
}
- (void)wheelX:(CGFloat)dx y:(CGFloat)dy zoom:(BOOL)zoom point:(NSPoint)p time:(double)t {
    EditorEvent e = {.kind = zoom ? 5 : 4, .x = p.x, .y = p.y};
    if (zoom)
        e.dx = exp2(-.02 * MAX(-25, MIN(25, dy)));
    else {
        e.dx = -1.6 * dx;
        e.dy = -1.6 * dy;
    }
    [self send:e at:t];
}
- (void)scrollWheel:(NSEvent *)event {
    double t = CACurrentMediaTime() * 1000;
    NSPoint p = [self position:event];
    CGFloat unit = event.hasPreciseScrollingDeltas ? 1 : 16;
    CGFloat dx = -event.scrollingDeltaX * unit, dy = -event.scrollingDeltaY * unit;
    if (_cursor.x < _panel.left && _cursor.y >= _panel.top) {
        _scroll = MAX(
            0, MIN(_scroll + dy, 28 * MAX(0, (NSInteger)_s.count - (NSInteger)self.visibleRows)));
        self.needsDisplay = YES;
        return;
    }
    if (!NSPointInRect(_cursor, self.canvas))
        return;
    BOOL zoom =
        event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl) ? YES : NO;
    if (!zoom && event.modifierFlags & NSEventModifierFlagShift) {
        if (!dx)
            dx = dy;
        dy = 0;
    }
    [self wheelX:dx y:dy zoom:zoom point:p time:t];
}
- (void)magnifyWithEvent:(NSEvent *)e {
    NSPoint p = [self position:e];
    if (NSPointInRect(_cursor, self.canvas))
        [self command:(EditorEvent){.kind = 5, .x = p.x, .y = p.y, .dx = 1 + e.magnification}];
}
- (void)keyDown:(NSEvent *)e {
    NSString *k = e.charactersIgnoringModifiers.lowercaseString;
    BOOL cmd = (e.modifierFlags & NSEventModifierFlagCommand) != 0;
    if (cmd && [k isEqual:@"z"])
        [self command:(EditorEvent){.kind = (e.modifierFlags & NSEventModifierFlagShift) ? 9 : 8}];
    else if (cmd && [k isEqual:@"0"])
        [self command:(EditorEvent){.kind = 12}];
    else if (e.keyCode == 53) {
        _down = NO;
        [self command:(EditorEvent){.kind = 13}];
    } else if (!cmd && ([k isEqual:@"h"] || [k isEqual:@"v"]))
        [self command:(EditorEvent){.kind = 10, .id = [k isEqual:@"h"]}];
    else if (!cmd && e.keyCode == 49 && !e.isARepeat && !_s.view.tool) {
        _space = YES;
        [self command:(EditorEvent){.kind = 10, .id = 1}];
    } else
        [super keyDown:e];
}
- (void)keyUp:(NSEvent *)e {
    if (_space && e.keyCode == 49) {
        _space = NO;
        [self command:(EditorEvent){.kind = 10}];
    }
}
// Feed the same pixel wheel events as the desktop performance driver through
// the normal AppKit responder. Replay never waits on the render thread per tick.
- (void)tick {
    int dx = _phase == 3 ? 4 : _phase < 4 ? 10 : 0;
    int dy = _phase < 4 ? 14 : _phase == 4 ? 4 : -4;
    CGEventRef wheel =
        CGEventCreateScrollWheelEvent2(NULL, kCGScrollEventUnitPixel, 2, -dy, -dx, 0);
    NSPoint middle = [self convertPoint:NSMakePoint(_s.view.width / 2, _s.view.height / 2)
                                 toView:nil];
    NSPoint global = [self.window convertPointToScreen:middle];
    CGEventSetLocation(
        wheel, CGPointMake(global.x, NSMaxY(NSScreen.screens.firstObject.frame) - global.y));
    CGEventSetFlags(wheel, _phase >= 4 ? kCGEventFlagMaskCommand : 0);
    NSEvent *event = [NSEvent eventWithCGEvent:wheel];
    CFRelease(wheel);
    [self scrollWheel:event];
    if (++_step < (_phase < 4 ? 360 : 270)) {
        [self performSelector:@selector(tick) withObject:nil afterDelay:.016];
    } else {
        EditorView v = _s.view;
        fprintf(stderr, "phase=%u sent=%ld scale=%.9g x=%.5f y=%.5f\n", _phase, (long)_step,
                v.scale, v.tx * v.scale, v.ty * v.scale);
        [self performSelector:@selector(nextPhase) withObject:nil afterDelay:.6];
    }
}
- (void)nextPhase {
    uint32_t next = _phase + 1;
    if (next > 5) {
        _completed = YES;
        [self.window close];
        return;
    }
    _phase = 0;
    if (next < 5) {
        float x = _s.view.width / 2, y = _s.view.height / 2;
        [self command:(EditorEvent){.kind = 15}];
        [self command:(EditorEvent){.kind = 4, .dx = x - 120, .dy = y - 220}];
        [self command:(EditorEvent){.kind = 14,
                                    .x = x,
                                    .y = y,
                                    .dx = next == 2   ? .1
                                          : next == 3 ? .02
                                                      : 1}];
    }
    _phase = next;
    _step = 0;
    [self performSelector:@selector(tick) withObject:nil afterDelay:next == 5 ? .016 : 1.5];
}
- (void)begin {
    if (!crystal_full(_owner)) {
        if (CACurrentMediaTime() - _started > 45) {
            fprintf(stderr, "No complete presentation within 45s\n");
            [self.window close];
            return;
        }
        [self performSelector:@selector(begin) withObject:nil afterDelay:.025];
        return;
    }
    fprintf(stderr, "first full observed after %.2f ms from attach\n",
            (CACurrentMediaTime() - _started) * 1000);
    [self performSelector:@selector(nextPhase) withObject:nil afterDelay:1.6];
    if (getenv("CRYSTAL_NATIVE_STILL"))
        [self performSelector:@selector(still) withObject:nil afterDelay:1];
}
- (void)still {
    crystal_still(_owner, getenv("CRYSTAL_NATIVE_STILL"));
}
- (BOOL)attach:(void *)owner replay:(BOOL)replay surface:(NSView *)surface {
    _started = CACurrentMediaTime();
    _owner = owner;
    _replay = replay;
    _cursor = NSMakePoint(-1, -1);
    _surface = surface;
    _metal = [CAMetalLayer layer];
    _metal.device = MTLCreateSystemDefaultDevice();
    _metal.pixelFormat = MTLPixelFormatBGRA8Unorm;
    _metal.framebufferOnly = NO;
    _metal.presentsWithTransaction = NO;
    _surface.layer = _metal;
    _surface.wantsLayer = YES;
    [self updateSurface];
    NSSize s = _surface.frame.size;
    _ready = crystal_attach(owner, (__bridge void *)_metal, s.width, s.height,
                            self.window.backingScaleFactor, &_s);
    self.needsDisplay = YES;
    // Only the unattended replay owns a startup deadline. An interactive
    // window can be fully occluded and never receive a presentation receipt.
    if (_ready && _replay)
        [self performSelector:@selector(begin) withObject:nil afterDelay:.025];
    else if (_ready && getenv("CRYSTAL_NATIVE_STILL"))
        [self performSelector:@selector(still) withObject:nil afterDelay:1];
    return _ready;
}
@end

@interface EditorWindow : NSWindow
@end
@implementation EditorWindow
- (BOOL)canBecomeKeyWindow {
    return YES;
}
@end

int32_t crystal_window_run(void *owner, bool demo, bool replay) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        app.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
        NSMenu *bar = [NSMenu new];
        NSMenuItem *item = [bar addItemWithTitle:@"Crystal Native" action:nil keyEquivalent:@""];
        NSMenu *menu = [NSMenu new];
        [menu addItemWithTitle:@"Close Window" action:@selector(performClose:) keyEquivalent:@"w"];
        [menu addItemWithTitle:@"Quit Crystal Native"
                        action:@selector(performClose:)
                 keyEquivalent:@"q"];
        item.submenu = menu;
        app.mainMenu = bar;
        [app finishLaunching];
        NSRect screen = NSScreen.mainScreen.visibleFrame;
        NSRect frame = replay ? NSMakeRect(screen.origin.x, NSMaxY(screen) - 870, 1440, 870)
                              : NSMakeRect(0, 0, MIN(1320, screen.size.width),
                                           MIN(790, screen.size.height - 38));
        NSWindowStyleMask style = replay ? NSWindowStyleMaskBorderless
                                         : NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                                               NSWindowStyleMaskResizable |
                                               NSWindowStyleMaskMiniaturizable;
        NSWindow *window = [[EditorWindow alloc] initWithContentRect:frame
                                                           styleMask:style
                                                             backing:NSBackingStoreBuffered
                                                               defer:NO];
        window.releasedWhenClosed = NO;
        window.title = demo ? @"Kinetic Forms — Crystal Native" : @"Crystal Native";
        window.acceptsMouseMovedEvents = YES;
        window.contentMinSize = NSMakeSize(940, 600);
        if (!replay)
            [window center];
        CanvasRoot *root = [[CanvasRoot alloc] initWithFrame:window.contentView.bounds];
        window.contentView = root;
        root.wantsLayer = YES;
        NSView *surface = [[NSView alloc] initWithFrame:root.bounds];
        [root addSubview:surface];
        EditorOverlay *overlay = [[EditorOverlay alloc] initWithFrame:root.bounds];
        overlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        overlay.wantsLayer = YES;
        [root addSubview:overlay];
        [window makeKeyAndOrderFront:nil];
        [window makeFirstResponder:overlay];
        [app activate];
        fprintf(stderr, "window=%ld\n", (long)window.windowNumber);
        if (![overlay attach:owner replay:replay surface:surface]) {
            [window close];
            return 1;
        }
        window.delegate = overlay;
        [app run];
        window.delegate = nil;
        return replay && !overlay.completed ? 2 : 0;
    }
}
