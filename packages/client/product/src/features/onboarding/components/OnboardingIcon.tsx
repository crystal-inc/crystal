import { onboardingIconPaths } from './iconPaths';

export type OnboardingIconName = keyof typeof onboardingIconPaths;

export function OnboardingIcon({
  name,
  selected,
}: {
  readonly name: OnboardingIconName;
  readonly selected: boolean;
}) {
  const icon = onboardingIconPaths[name];
  return (
    <svg
      aria-hidden='true'
      focusable='false'
      viewBox={icon.viewBox}
      className={`size-[18px] shrink-0 transition-colors ${selected ? 'text-app-ink' : 'text-app-menu'}`}
      fill='currentColor'
    >
      {icon.paths.map((path, index) => (
        <path key={index} d={path.d} />
      ))}
    </svg>
  );
}
