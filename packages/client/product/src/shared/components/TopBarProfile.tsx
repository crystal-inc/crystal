import sampleProfile from '@/assets/img/sample-profile.jpg';

/**
 * The profile mark at the bar's trailing corner — where every tool this
 * audience uses keeps identity, so the eye finds it without learning anything.
 *
 * It is a MARK, not a control: there is no account surface to open yet, and a
 * button that does nothing teaches people to stop clicking things. The photo
 * is a bundled sample standing in for the account system; when accounts land,
 * this is where their picture (and menu) goes.
 */
export function TopBarProfile() {
  return (
    <img
      src={sampleProfile}
      alt='Your profile'
      title='Your profile'
      draggable={false}
      className='size-[26px] shrink-0 select-none rounded-full object-cover'
      // The hairline keeps the photo's own light edges from dissolving into
      // the white bar; the surface shadow is the same lift every raised tile
      // in this chrome carries, so the disc reads as sitting ON the bar
      // rather than printed into it.
      style={{
        boxShadow:
          'inset 0 0 0 1px var(--panel-border), var(--app-surface-shadow)',
      }}
    />
  );
}
