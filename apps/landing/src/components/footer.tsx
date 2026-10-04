import Link from 'next/link';
import type { JSX } from 'react';

export function Footer(): JSX.Element {
  return (
    <footer className='landing-footer landing-container'>
      <p>© {new Date().getFullYear()} Crystal</p>
      <nav aria-label='Footer legal' className='footer-legal'>
        <Link href='/terms' prefetch={false}>
          Terms
        </Link>
        <Link href='/privacy' prefetch={false}>
          Privacy
        </Link>
      </nav>
      <a className='footer-back-to-top' href='#main-content'>
        Back to top ↑
      </a>
    </footer>
  );
}
