import {
  Bookshelf,
  Folder,
  Search,
  type IconComponent,
} from '@repo/ui-kit/icons';

export const AGENT_DEFAULT_PROJECT = {
  value: 'website-redesign',
  label: 'Website Redesign',
} as const;

export const AGENT_SOURCES = [
  { value: 'all-sources', label: 'All sources' },
  { value: 'team-library', label: 'Team library' },
  { value: 'web', label: 'Web' },
] as const;

export const AGENT_MODEL_LABEL = 'Opus 5.0';

export interface AgentSuggestion {
  title: string;
  description: string;
  prompt: string;
  icon: IconComponent;
}

export const AGENT_SUGGESTIONS: readonly AgentSuggestion[] = [
  {
    title: 'Start a workspace',
    description: 'Create a new workspace or continue work in a project.',
    prompt: 'Help me start a workspace for a new project.',
    icon: Folder,
  },
  {
    title: 'Organize sources',
    description: 'Collect references and connect them with project context.',
    prompt: 'Help me organize the sources for this workspace.',
    icon: Bookshelf,
  },
  {
    title: 'Research a topic',
    description: 'Explore a question and turn the findings into useful work.',
    prompt: 'Research a topic and turn the findings into a workspace.',
    icon: Search,
  },
] as const;
