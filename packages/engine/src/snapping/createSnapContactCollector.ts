import type { Bounds, Point } from '../geometry/types';
import { getSnapContacts } from './getSnapContacts';
import type { SnapAxis } from './types';

/** Call-local geometry for one moving outline, bounded by its snap coordinates. */
export function createSnapContactCollector(bounds: Bounds) {
  const xContacts = new Map<number, readonly Point[]>();
  const yContacts = new Map<number, readonly Point[]>();
  return (axis: SnapAxis, value: number): readonly Point[] => {
    const contactsByValue = axis === 'x' ? xContacts : yContacts;
    let contacts = contactsByValue.get(value);
    if (!contacts) {
      contacts = getSnapContacts(bounds, axis, value);
      contactsByValue.set(value, contacts);
    }
    return contacts;
  };
}
