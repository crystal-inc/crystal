import type {
  AccessSource,
  ResourceSharingSnapshot,
} from '@repo/api-contracts';
const labels: Record<AccessSource['kind'], string> = {
  owner: 'Owner access',
  admin: 'Team administrator access',
  'team-default': 'Team default access',
  'project-grant': 'Access inherited from project',
  'file-grant': 'Direct file access',
  link: 'Access through a signed-in link',
};
export function AccessSources({
  sharing,
}: {
  sharing: ResourceSharingSnapshot;
}) {
  return (
    <section
      aria-label='Your effective access'
      className='flex flex-col gap-3 rounded-lg bg-app-control p-3'
    >
      <h3 className='text-label font-semibold'>
        Your access:{' '}
        {sharing.access.capabilities.canEdit ? 'Can edit' : 'Can view'}
      </h3>
      <ul className='flex flex-col gap-1 text-caption text-foreground-muted'>
        {sharing.access.sources.map((source, index) => (
          <li key={`${source.kind}:${source.resource.id}:${index}`}>
            <span>
              {source.kind === 'project-grant' &&
              sharing.access.resource.kind === 'project' &&
              source.resource.kind === 'project' &&
              sharing.access.resource.id === source.resource.id
                ? 'Direct project access'
                : labels[source.kind]}
            </span>{' '}
            · {source.level === 'edit' ? 'Can edit' : 'Can view'}
          </li>
        ))}
      </ul>
      {sharing.administratorAccess ? (
        <div
          role='group'
          aria-label='Team administrators'
          className='border-t border-border pt-2 text-caption'
        >
          <p className='font-medium'>Team administrators</p>
          <p className='text-foreground-muted'>
            Owners and admins can always view this team’s private projects and
            files. Admins need separate edit access. This access cannot be
            removed here.
          </p>
        </div>
      ) : (
        <p className='text-caption text-foreground-muted'>
          Personal Drafts are outside teams. Team administrators do not gain
          access to them.
        </p>
      )}
      <p className='text-caption text-foreground-muted'>
        Removing a direct grant leaves any other access sources in place.
      </p>
    </section>
  );
}
