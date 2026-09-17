import {
  Folder,
  Bookshelf,
  Search,
  type IconComponent,
} from '@repo/ui-kit/icons';
interface AgentSuggestion {
  title: string;
  description: string;
  prompt: string;
  icon: IconComponent;
}
export const AGENT_SUGGESTIONS: readonly AgentSuggestion[] = [
  {
    title: 'Design a landing page',
    description: 'Introduce a product with a clear call to action.',
    prompt:
      'Design a landing page for a creative studio with a hero, selected work, and a contact section.',
    icon: Folder,
  },
  {
    title: 'Create a dashboard',
    description: 'Make data and everyday actions easy to find.',
    prompt:
      'Design a billing dashboard with usage, recent invoices, and a clear payment status.',
    icon: Bookshelf,
  },
  {
    title: 'Explore a mobile screen',
    description: 'Build a focused screen for a small display.',
    prompt:
      'Design a mobile task list with today’s tasks, completion controls, and a clear add-task action.',
    icon: Search,
  },
];
