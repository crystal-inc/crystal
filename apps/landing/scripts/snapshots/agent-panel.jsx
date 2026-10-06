import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AiChatHeader } from '@/features/editor/ai-chat/AiChatHeader';
import { AiChatTranscript } from '@/features/editor/ai-chat/AiChatTranscript';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import { DesignApprovalModeSelect } from '@/features/design-agent/ui/DesignApprovalModeSelect';
import { Select } from '@repo/ui-kit/inputs/Select';
const noop = () => {};
const task = {
  id: 'landing-demo',
  title: 'Design project navigation',
  messages: [],
  selectedModel: 'demo',
  createdAt: 0,
  updatedAt: 0,
};
const items = [
  {
    kind: 'message',
    id: 'prompt',
    role: 'user',
    content:
      'Create a pill-shaped project navigation: Overview, Activity, and Settings. Add simple icons and a black active tab.',
  },
  {
    kind: 'message',
    id: 'reply',
    role: 'assistant',
    content:
      'I’ll build the capsule, add the three views, and refine the active state.',
  },
  {
    kind: 'activity',
    id: 'working',
    label: 'Building on the canvas',
    status: 'in-progress',
    rootProgress: true,
  },
];
function Composer({ working = false }) {
  return (
    <AiChatInput
      id='editor-ai-chat-composer'
      value=''
      onValueChange={noop}
      action={working ? 'stop' : 'send'}
      onStop={noop}
      attachmentActions={<DesignApprovalModeSelect disabled={working} />}
      actionLeading={
        <Select
          aria-label='AI model'
          value='demo'
          onChange={noop}
          options={[{ value: 'demo', label: 'Claude Sonnet 4.6' }]}
          disabled={working}
          appearance='plain'
          menuSurface='floating'
          className='min-w-0 max-w-56 focus-visible:outline-foreground'
        />
      }
    />
  );
}
const html = renderToStaticMarkup(
  <>
    <div
      className='flex h-full min-w-0 items-center gap-1.5'
      style={{ height: 42, paddingLeft: 80, paddingRight: 6 }}
    >
      <AiChatHeader
        task={task}
        onRename={noop}
        onDuplicate={noop}
        onDelete={noop}
      />
    </div>
    <section
      aria-label='AI conversation'
      className='relative flex min-h-0 flex-col bg-app-surface'
      style={{ height: 758 }}
    >
      <AiChatTranscript
        items={items}
        nodeLabel={() => 'Design agent'}
        onOpenNode={noop}
      />
      <div className='shrink-0 px-3 pb-3 pt-3'>
        <Composer working />
        <template id='landing-working-composer'>
          <Composer working />
        </template>
        <template id='landing-completed-composer'>
          <Composer />
        </template>
      </div>
    </section>
  </>,
);
process.stdout.write(html);
