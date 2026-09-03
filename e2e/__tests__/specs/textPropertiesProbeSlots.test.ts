import assert from 'node:assert/strict';
import test from 'node:test';

import { TEXT_PROPERTIES_PROBE_SLOTS } from '../../specs/editor/creation/text/_textPropertiesProbeSlots.ts';

const RESERVED_PROBE_REGION = {
  x: 300,
  y: 520,
  width: 540,
  height: 90,
} as const;
const EDGE_MARGIN = 16;
const MULTI_PROBE_SEPARATION = 160;
const GEOMETRY_SEPARATION = 32;
const FLOATING_SIDEBAR_RIGHT_EDGE = 270;
const FLOATING_TOOLBAR_HIT_REGION = {
  x: 240,
  y: 552,
  width: 280,
  height: 58,
} as const;

function pointIsInside(
  point: Readonly<{ x: number; y: number }>,
  region: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>,
): boolean {
  return (
    point.x >= region.x &&
    point.x <= region.x + region.width &&
    point.y >= region.y &&
    point.y <= region.y + region.height
  );
}

test('text-property probe slots stay finite and inside the mirrored product reservation', () => {
  const minX = RESERVED_PROBE_REGION.x + EDGE_MARGIN;
  const maxX =
    RESERVED_PROBE_REGION.x + RESERVED_PROBE_REGION.width - EDGE_MARGIN;
  const minY = RESERVED_PROBE_REGION.y + EDGE_MARGIN;
  const maxY =
    RESERVED_PROBE_REGION.y + RESERVED_PROBE_REGION.height - EDGE_MARGIN;

  for (const [name, point] of Object.entries(TEXT_PROPERTIES_PROBE_SLOTS)) {
    assert.ok(Number.isFinite(point.x), `${name}.x must be finite`);
    assert.ok(Number.isFinite(point.y), `${name}.y must be finite`);
    assert.ok(point.x >= minX, `${name} must clear the region's left edge`);
    assert.ok(point.x <= maxX, `${name} must clear the region's right edge`);
    assert.ok(point.y >= minY, `${name} must clear the region's top edge`);
    assert.ok(point.y <= maxY, `${name} must clear the region's bottom edge`);
  }
});

test('independent text-property probes have deterministic spatial separation', () => {
  const probes = [
    ['primary', TEXT_PROPERTIES_PROBE_SLOTS.primary],
    ['secondary', TEXT_PROPERTIES_PROBE_SLOTS.secondary],
    ['tertiary', TEXT_PROPERTIES_PROBE_SLOTS.tertiary],
  ] as const;

  for (let leftIndex = 0; leftIndex < probes.length; leftIndex += 1) {
    const left = probes[leftIndex];
    assert.ok(left);
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < probes.length;
      rightIndex += 1
    ) {
      const right = probes[rightIndex];
      assert.ok(right);
      const distance = Math.hypot(
        right[1].x - left[1].x,
        right[1].y - left[1].y,
      );
      assert.ok(
        distance >= MULTI_PROBE_SEPARATION,
        `${left[0]} and ${right[0]} must be separated`,
      );
    }
  }
});

test('probe clicks and geometry drag avoid the floating toolbar hit region', () => {
  for (const [name, point] of Object.entries(TEXT_PROPERTIES_PROBE_SLOTS)) {
    assert.equal(
      pointIsInside(point, FLOATING_TOOLBAR_HIT_REGION),
      false,
      `${name} must avoid the floating toolbar`,
    );
  }

  const dragFrom = TEXT_PROPERTIES_PROBE_SLOTS.geometryDragFrom;
  const dragTo = TEXT_PROPERTIES_PROBE_SLOTS.geometryDragTo;
  assert.ok(
    dragTo.x < FLOATING_TOOLBAR_HIT_REGION.x ||
      dragFrom.x >
        FLOATING_TOOLBAR_HIT_REGION.x + FLOATING_TOOLBAR_HIT_REGION.width ||
      dragTo.y < FLOATING_TOOLBAR_HIT_REGION.y ||
      dragFrom.y >
        FLOATING_TOOLBAR_HIT_REGION.y + FLOATING_TOOLBAR_HIT_REGION.height,
    'complete geometry drag must avoid the floating toolbar',
  );
});

test('text-property probes stay clear of the floating canvas sidebar', () => {
  for (const [name, point] of Object.entries(TEXT_PROPERTIES_PROBE_SLOTS)) {
    assert.ok(
      point.x > FLOATING_SIDEBAR_RIGHT_EDGE,
      `${name} must clear the floating canvas sidebar`,
    );
  }
});

test('geometry probes reserve an ordered drag rectangle away from the click probe', () => {
  const click = TEXT_PROPERTIES_PROBE_SLOTS.geometryClick;
  const dragFrom = TEXT_PROPERTIES_PROBE_SLOTS.geometryDragFrom;
  const dragTo = TEXT_PROPERTIES_PROBE_SLOTS.geometryDragTo;

  assert.ok(dragFrom.x < dragTo.x, 'drag x coordinates must increase');
  assert.ok(dragFrom.y < dragTo.y, 'drag y coordinates must increase');

  const dragRectangle = {
    x: dragFrom.x,
    y: dragFrom.y,
    width: dragTo.x - dragFrom.x,
    height: dragTo.y - dragFrom.y,
  };
  assert.ok(
    dragRectangle.x >= RESERVED_PROBE_REGION.x + EDGE_MARGIN,
    "drag rectangle must clear the region's left edge",
  );
  assert.ok(
    dragRectangle.y >= RESERVED_PROBE_REGION.y + EDGE_MARGIN,
    "drag rectangle must clear the region's top edge",
  );
  assert.ok(
    dragRectangle.x + dragRectangle.width <=
      RESERVED_PROBE_REGION.x + RESERVED_PROBE_REGION.width - EDGE_MARGIN,
    "drag rectangle must clear the region's right edge",
  );
  assert.ok(
    dragRectangle.y + dragRectangle.height <=
      RESERVED_PROBE_REGION.y + RESERVED_PROBE_REGION.height - EDGE_MARGIN,
    "drag rectangle must clear the region's bottom edge",
  );

  const horizontalDistance = Math.max(
    dragRectangle.x - click.x,
    0,
    click.x - (dragRectangle.x + dragRectangle.width),
  );
  const verticalDistance = Math.max(
    dragRectangle.y - click.y,
    0,
    click.y - (dragRectangle.y + dragRectangle.height),
  );
  assert.ok(
    Math.hypot(horizontalDistance, verticalDistance) >= GEOMETRY_SEPARATION,
    'geometry click must be separated from the complete drag rectangle',
  );
});
