'use client';

import { useId, useState, type FormEvent, type JSX } from 'react';
import { useCopy } from '../i18n/locale-context';
import { mailtoHref } from '../lib/mailto';

/**
 * A mail app's new-message window, addressed to the team. The reader writes
 * the subject and the message here; Send is a link to their own mail app with
 * both filled in, kept current as they type, and the mail app sends it.
 */
export function ContactMessage(): JSX.Element {
  const copy = useCopy().contact.message;
  const id = useId();

  const [href, setHref] = useState(() =>
    mailtoHref(copy.to, { subject: copy.subject }),
  );

  function compose(event: FormEvent<HTMLFormElement>): void {
    const form = new FormData(event.currentTarget);
    const subject = String(form.get('subject') ?? '').trim() || copy.subject;
    const body = String(form.get('body') ?? '').trim();
    setHref(mailtoHref(copy.to, { subject, body }));
  }

  return (
    <form
      aria-label={copy.label}
      className='contact-message editor-window'
      onInput={compose}
      onSubmit={(event) => event.preventDefault()}
    >
      {/* The editor's titlebar: the window's lights and the message's name. */}
      <div className='contact-message-bar'>
        <span aria-hidden='true' className='contact-message-lights'>
          <span />
          <span />
          <span />
        </span>
        <span className='contact-message-title'>{copy.window}</span>
      </div>
      <div className='contact-message-tray editor-tray'>
        <div className='contact-message-field'>
          <label className='contact-message-label' htmlFor={`${id}-subject`}>
            {copy.subjectLabel}
          </label>
          <input
            autoComplete='off'
            className='contact-message-input'
            id={`${id}-subject`}
            name='subject'
            placeholder={copy.subject}
            type='text'
          />
        </div>
        <label className='sr-only' htmlFor={`${id}-body`}>
          {copy.bodyLabel}
        </label>
        <textarea
          className='contact-message-body'
          id={`${id}-body`}
          name='body'
          placeholder={copy.bodyPlaceholder}
          rows={6}
        />
        <div className='contact-message-foot'>
          <span className='contact-message-note'>{copy.sendNote}</span>
          <a
            className='hero-primary hero-action inline-flex items-center justify-center rounded-full font-medium text-white'
            href={href}
          >
            {copy.send}
          </a>
        </div>
      </div>
    </form>
  );
}
