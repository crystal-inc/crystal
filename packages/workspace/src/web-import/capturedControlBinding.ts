/** Stable delegated controls survive body replacement during an HTML runtime patch. */
export function capturedControlBinding(
  controls: string,
  activate: string,
): string {
  return `const controlReleases = new Map();
const controlScope = body => {
  const key = body.parentElement?.getAttribute('data-crystal-key') ?? '';
  if (!key.startsWith('[')) return null;
  try {
    const value = JSON.parse(key);
    return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : null;
  } catch { return null; }
};
const controlElement = alias => crystal.els(crystal.refs[alias]).find(candidate => controlScope(candidate) === controlScope(el)) ?? null;
const syncControls = () => {
  const activeElements = new Set();
  for (const control of ${controls}) {
    const element = controlElement(control.id);
    if (!element) continue;
    activeElements.add(element);
    if (controlReleases.has(element)) continue;
    const role = element.getAttribute('role');
    const tabIndex = element.getAttribute('tabindex');
    const cursor = element.style.getPropertyValue('cursor');
    const priority = element.style.getPropertyPriority('cursor');
    element.setAttribute('role', 'button');
    element.setAttribute('tabindex', '0');
    element.style.cursor = 'pointer';
    controlReleases.set(element, () => {
      if (role === null) element.removeAttribute('role'); else element.setAttribute('role', role);
      if (tabIndex === null) element.removeAttribute('tabindex'); else element.setAttribute('tabindex', tabIndex);
      if (cursor) element.style.setProperty('cursor', cursor, priority); else element.style.removeProperty('cursor');
    });
  }
  for (const [element, release] of controlReleases) {
    if (activeElements.has(element)) continue;
    release();
    controlReleases.delete(element);
  }
};
const activateControl = event => {
  if (event.defaultPrevented) return;
  if (event.type === 'keydown' && (!['Enter', ' '].includes(event.key) || event.repeat)) return;
  if (event.type === 'click' && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
  const control = ${controls}.find(candidate => controlElement(candidate.id)?.contains(event.target));
  if (!control) return;
  syncControls();
  event.preventDefault();
  ${activate}
};
document.addEventListener('click', activateControl);
document.addEventListener('keydown', activateControl);
const controlObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(syncControls);
controlObserver?.observe(document, { childList: true, subtree: true });
syncControls();
const releaseControls = () => {
  controlObserver?.disconnect();
  document.removeEventListener('click', activateControl);
  document.removeEventListener('keydown', activateControl);
  controlReleases.forEach(release => release());
  controlReleases.clear();
};`;
}
