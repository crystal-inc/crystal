import { PageTab } from './PageTab';
import { TAB_SLOT_CLASS_NAME } from './styles';
import { TabStrip } from './TabStrip';

/** The place a dashboard window shows, as the open tab of its titlebar; `onClose` leaves it. */
export function PlaceTab({
  name,
  onClose,
}: {
  name: string;
  onClose?: () => void;
}) {
  return (
    <div className='h-full min-w-0'>
      <TabStrip label='Open place'>
        <span className={`${TAB_SLOT_CLASS_NAME} h-full`}>
          <PageTab id='place' name={name} active onClose={onClose} />
        </span>
      </TabStrip>
    </div>
  );
}
