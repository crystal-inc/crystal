// The DOM project does not compile Tailwind. Install the utility whose computed
// value is part of WorkSurfaceFrame hit-testing contracts.
const pointerEventsStyle = document.createElement('style');
pointerEventsStyle.textContent = `
  .pointer-events-auto {
    pointer-events: auto;
  }
`;
document.head.append(pointerEventsStyle);
