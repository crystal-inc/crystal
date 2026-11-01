import { expect, it } from 'vitest';
import { installTextEditingPolicy } from '@/shared/dom/installTextEditingPolicy';

it('disables text correction for already focused and subsequently mounted app controls, including portals', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const initial = document.createElement('input');
  initial.autocomplete = 'email';
  host.append(initial);
  initial.focus();
  const dispose = installTextEditingPolicy(document);
  try {
    expect(initial.getAttribute('autocorrect')).toBe('off');
    expect(initial.autocomplete).toBe('email');
    for (const tag of ['input', 'textarea', 'div']) {
      const element = document.createElement(tag);
      if (tag === 'div') element.contentEditable = 'true';
      element.setAttribute('autocorrect', 'on');
      element.setAttribute('autocapitalize', 'sentences');
      element.spellcheck = true;
      // Portalled/new controls need no wrapper or per-component attributes.
      host.append(element);
      let correctionDuringFocus: string | null = null;
      element.addEventListener('focus', () => {
        correctionDuringFocus = element.getAttribute('autocorrect');
      });
      element.focus();
      expect(document.activeElement).toBe(element);
      expect(correctionDuringFocus).toBe('off');
      expect(element.getAttribute('autocapitalize')).toBe('off');
      expect(element.spellcheck).toBe(false);
      if ('autocorrect' in element)
        expect(Reflect.get(element, 'autocorrect')).toBe(false);
    }
  } finally {
    dispose();
    host.remove();
  }
  const next = document.createElement('input');
  next.setAttribute('autocorrect', 'on');
  document.body.append(next);
  try {
    next.focus();
    expect(next.getAttribute('autocorrect')).toBe('on');
  } finally {
    next.remove();
  }
});
