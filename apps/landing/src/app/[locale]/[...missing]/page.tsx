import { notFound } from 'next/navigation';

/** Any path no page answers, in any language: the language's 404. */
export default function Missing() {
  notFound();
}
