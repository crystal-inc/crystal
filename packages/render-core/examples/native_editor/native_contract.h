#pragma once
#include <stdint.h>
#include <stdbool.h>

// Absolute document coordinates in points. All geometry is unscaled.
// For a viewport point p the corresponding world point is p/scale - translation.
typedef struct {
    uint32_t id, parent, kind, depth;
    float x, y, w, h;
} EditorNode;

typedef struct {
    double tx, ty;
    float scale, width, height;
    uint32_t selected, tool;
    bool undo, redo, dragging;
} EditorView;

// Coordinates are relative to the canvas in points with a top-left origin.
// kind 1 pointer down, 2 drag, 3 up, 4 pan by dx/dy points, 5 zoom at x,y by dx ratio,
// 6 select id, 7 update field (id=1 X/2 Y/3 W/4 H, dx=value), 8 undo, 9 redo,
// 10 tool (id 0 select, 1 pan), 11 size (dx width, dy height), 12 fit, 13 cancel,
// 14 set absolute zoom at x,y using dx, 15 reset to (0,0,1), 16 publish settled zoom.
typedef struct { uint32_t kind, id; float x, y, dx, dy; } EditorEvent;

// Model owns mutable geometry, returns the changed node id, zero for view/selection only.
// nodes stay in paint order. Nonzero ids, 0 indicates no selection.
uint64_t crystal_editor_new(EditorView *view);
void crystal_editor_drop(uint64_t model);
uint32_t crystal_editor_event(uint64_t model, EditorView *view, EditorNode *nodes,
                             uint64_t count, const EditorEvent *event);

// Native chrome overlays the content view. Canvas dimensions are the remaining area.
typedef struct { float left, top, right, bottom; } EditorInsets;
void crystal_editor_insets(float width, float height, EditorInsets *out);
// rows are the visible subset of layers, at most 60 in display order. selected may be empty (id=0).
// ctx is an NSView handle for synchronous AppKit drawing helpers. Mouse coordinates in full view.
// Commands: same as EditorEvent except 20 opens numeric field, 21 zoom out, 22 zoom in, 23 center 100%.
void crystal_editor_chrome(uint64_t ctx, const EditorView *view, const EditorNode *selected,
                           const EditorNode *rows, uint64_t count, float mx, float my, EditorEvent *hit);
// UI helper for field editing, returns the selected field frame in x,y,w,h using node fields.
void crystal_editor_field(const EditorView *view, uint32_t field, EditorNode *frame);
