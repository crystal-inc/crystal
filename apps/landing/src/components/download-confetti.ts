const colors = ['#9c79ef', '#d6bfff', '#ed8dc2', '#ffb398', '#888ef3'];

export function celebrateDownload(button: HTMLAnchorElement) {
  if (
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    typeof Element.prototype.animate !== 'function'
  ) {
    return;
  }

  const { left, top, width, height } = button.getBoundingClientRect();
  const burst = document.createElement('div');
  burst.setAttribute('aria-hidden', 'true');
  burst.setAttribute('data-download-confetti', '');
  Object.assign(burst.style, {
    position: 'fixed',
    left: `${left + width / 2}px`,
    top: `${top + height / 2}px`,
    width: '0',
    height: '0',
    pointerEvents: 'none',
    zIndex: '100',
  });
  document.body.append(burst);

  const animations = Array.from({ length: 27 }, (_, index) => {
    const particle = document.createElement('span');
    const angle = (index * Math.PI * 2) / 27;
    const distance = 35 + Math.random() * 108;
    const x = Math.cos(angle) * distance;
    const y = Math.sin(angle) * distance * 0.62 - 32;
    const spin = (x < 0 ? -1 : 1) * (130 + index * 11);

    Object.assign(particle.style, {
      position: 'absolute',
      width: index % 3 === 0 ? '5px' : '7px',
      height: index % 3 === 0 ? '5px' : '10px',
      borderRadius: index % 3 === 0 ? '50%' : '2px',
      backgroundColor: colors[index % colors.length],
    });
    burst.append(particle);
    return particle.animate(
      [
        { transform: 'translate(0, 0) scale(.45)', opacity: 0 },
        {
          transform: `translate(${x * 0.45}px, ${y * 0.85}px) rotate(${spin * 0.3}deg)`,
          opacity: 1,
          offset: 0.27,
        },
        {
          transform: `translate(${x}px, ${y + 90}px) rotate(${spin}deg)`,
          opacity: 0,
        },
      ],
      { duration: 650 + (index % 5) * 42, easing: 'ease-out' },
    ).finished;
  });
  void Promise.allSettled(animations).then(() => burst.remove());
}
