import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { HeroMesh } from './hero-mesh';
import { ToolPlayground } from './tool-playground';
import { WaitlistTrigger } from './waitlist';

export function Hero(): JSX.Element {
  return (
    <section className="size-full" data-section="hero">
      {/* No `isolate` on this container: band-lift must raise the gradient
          window above the fixed intro overlay (z-100), which an isolated
          stacking context would cap. */}
      <div
        className="relative size-full overflow-hidden bg-white"
        data-hero-visual
        data-motion-surface
      >
        {/* One fullscreen shader for the whole page. During the intro its
            clip-path is a circle over the mark's bottom dot (dot-to-band's 0%
            frame), which grows and unrounds into the band's rectangle —
            clip-path moves no pixels, so the running gradient never changes.
            band-lift holds it above the intro overlay only while that runs. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 z-0 overflow-hidden bg-[url('/gradient-strip.jpg')] bg-cover bg-bottom bg-no-repeat [clip-path:inset(calc(100%_-_var(--band-height))_0_0_0)] after:pointer-events-none after:absolute after:inset-0 after:bg-[image:var(--grain-texture)] after:bg-size-[180px_180px] after:opacity-50 after:mix-blend-soft-light after:content-[''] motion-safe:animate-[dot-appear_0.35s_ease_1.95s_both,dot-to-band_2.35s_cubic-bezier(0.6,0,0.25,1)_1.85s_both,band-lift_4.2s_step-end]"
          data-hero-field
        >
          <HeroMesh />
        </div>

        <div
          className="absolute inset-x-(--panel-inline-inset) top-0 bottom-[26svh] z-[1] flex flex-col items-center justify-center gap-[22px] text-center text-ink"
          data-hero-copy
        >
          <h1 className="m-0 text-[clamp(38px,4.6vw,72px)] leading-[1.05] font-[640] tracking-[-0.045em] text-balance text-ink motion-safe:animate-[hero-rise_0.6s_cubic-bezier(0.2,0.7,0.2,1)_4.05s_backwards] max-[899px]:text-[clamp(36px,7vw,56px)] max-[640px]:text-[clamp(32px,9.6vw,44px)]">
            {landingCopy.framer.hero.title}
          </h1>
          <WaitlistTrigger
            className="group m-0 inline-flex cursor-pointer items-center gap-[7px] p-0 text-[clamp(15px,1.15vw,18px)] font-[480] tracking-[-0.012em] text-muted underline decoration-black/20 underline-offset-[5px] transition-colors hover:text-ink hover:decoration-ink motion-safe:animate-[hero-rise_0.6s_cubic-bezier(0.2,0.7,0.2,1)_4.2s_backwards]"
            data-hero-support
            placement="hero"
          >
            {landingCopy.framer.hero.utility}
            <span
              aria-hidden="true"
              className="inline-block no-underline transition-transform group-hover:translate-x-[3px]"
            >
              →
            </span>
          </WaitlistTrigger>
        </div>
        {/* Sized and placed to match the previous bitmap's VISIBLE window,
            which sat inside transparent margins: widths are the old figure's
            × 0.842 (the window's share of its width), the aspect is the old
            window's own 2398/1598 ≈ 3/2, and the top offsets add the old
            window's top margin (10.94% of the old figure's height = 7.87% of
            its width), since the snapshot starts at the figure edge. */}
        <figure
          aria-label={landingCopy.framer.hero.editorAlt}
          className="absolute top-[calc(45svh+min(6.9vw,142px))] left-1/2 z-[2] m-0 aspect-[3/2] w-[min(74vw,1516px)] -translate-x-1/2 [container-type:inline-size] motion-safe:animate-[tool-rise_0.65s_cubic-bezier(0.3,1.15,0.35,1)_4.2s_backwards] max-[899px]:top-[calc(45svh+min(8.7vw,71px))] max-[899px]:w-[min(93vw,758px)] max-[640px]:top-[calc(56svh+8.8vw)] max-[640px]:w-[94vw]"
          data-product-screen
          id="product-preview"
          role="img"
        >
          {/* The REAL editor — a static DOM snapshot of the product with all
              its styles (public/editor-embed.html), not a rebuilt imitation.
              Its canvas is a blank <canvas>, so the live playground substrate
              shows through and a drawn rect slides UNDER the actual panels.
              The snapshot is a live DOM, so it REFLOWS: the capture happened
              in a 541px-tall window, but the iframe renders it at 1200×800
              (the old window's 3/2) and the inset-based editor layout fills
              the taller viewport. Width stays the captured 1200px (the baked
              absolute-px decorations are width-tied), and the whole thing is
              scaled to the figure in pure CSS — tan(atan2()) divides the
              container width by the design width into a scale factor. The
              radius + shadow are design-space px; the transform scales them
              with everything else. */}
          <iframe
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-[4] h-[800px] w-[1200px] origin-top-left rounded-[12px] border-0 [box-shadow:0_40px_120px_-20px_rgb(20_24_33/0.28),0_12px_36px_rgb(20_24_33/0.12)] [transform:scale(calc(tan(atan2(100cqw,1200px))))]"
            data-editor-chrome=""
            inert
            loading="eager"
            sandbox=""
            src="/editor-embed.html"
            tabIndex={-1}
            title={landingCopy.framer.hero.editorAlt}
          />
          {/* Pointing at the pictured editor hands the cursor to the tool:
              hold the left button to draw a rectangle, like inside Crystal. */}
          <ToolPlayground />
        </figure>
      </div>
    </section>
  );
}
