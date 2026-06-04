import { useState, type KeyboardEvent } from 'react';
import { ArrowUp, Settings2, Wrench, X } from 'lucide-react';
import type { UIMessage } from 'ai';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAIChat } from '@/features/editor/core/hooks/useAIChat';
import { useAiChatPanelStore } from '@/features/editor/core/stores/aiChatPanel';
import { AiChatSettings } from './AiChatSettings';
import { AcpPermissionModal } from './AcpPermissionModal';

/** Render one assistant/user message: text parts inline, tool calls as chips. */
function MessageView({ message }: { message: UIMessage }) {
  const isUser = message.role === 'user';
  return (
    <div className={cn('flex flex-col gap-1', isUser ? 'items-end' : 'items-start')}>
      {message.parts.map((part, i) => {
        if (part.type === 'text') {
          return (
            <div
              key={i}
              className={cn(
                'max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-5 whitespace-pre-wrap',
                isUser
                  ? 'bg-surface-hover text-foreground'
                  : 'bg-transparent text-foreground',
              )}
            >
              {part.text}
            </div>
          );
        }
        if (part.type.startsWith('tool-') || part.type === 'dynamic-tool') {
          const toolName = part.type === 'dynamic-tool' ? 'tool' : part.type.replace(/^tool-/, '');
          return (
            <div
              key={i}
              className="flex items-center gap-1.5 rounded-full bg-surface-hover px-2.5 py-1 text-xs text-foreground-secondary"
            >
              <Wrench size={12} strokeWidth={2} />
              <span>{toolName}</span>
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

/** ⌘J chat panel — streaming message list + input + tool-call indicators. */
export function AiChatPanel() {
  const open = useAiChatPanelStore((s) => s.open);
  const setOpen = useAiChatPanelStore((s) => s.setOpen);
  const { messages, sendMessage, status, isConfigured } = useAIChat();
  const [value, setValue] = useState('');
  const [showSettings, setShowSettings] = useState(false);

  if (!open) return null;

  const isBusy = status === 'submitted' || status === 'streaming';
  const canSend = value.trim().length > 0 && isConfigured && !isBusy;

  const send = () => {
    if (!canSend) return;
    void sendMessage({ text: value });
    setValue('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="absolute right-4 top-4 bottom-4 z-30 w-[360px]">
      <Glass>
        <div className="flex h-full w-full flex-col overflow-hidden rounded-[16px]">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-glass-border px-3 py-2">
            <span className="text-sm font-medium text-foreground">AI Chat</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Ustawienia"
                onClick={() => setShowSettings((s) => !s)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-foreground-secondary hover:bg-surface-hover hover:text-foreground"
              >
                <Settings2 size={15} strokeWidth={2} />
              </button>
              <button
                type="button"
                title="Zamknij (⌘J)"
                onClick={() => setOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-foreground-secondary hover:bg-surface-hover hover:text-foreground"
              >
                <X size={15} strokeWidth={2} />
              </button>
            </div>
          </div>

          {showSettings && <AiChatSettings />}

          <AcpPermissionModal />

          {/* Messages */}
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
            {!isConfigured && (
              <p className="text-xs text-foreground-secondary">
                Wprowadź klucz API w ustawieniach (ikona koła zębatego), aby rozpocząć.
              </p>
            )}
            {messages.map((m) => (
              <MessageView key={m.id} message={m} />
            ))}
            {isBusy && (
              <div className="text-xs text-foreground-secondary">Generowanie…</div>
            )}
          </div>

          {/* Composer */}
          <div className="border-t border-glass-border p-2">
            <div className="relative">
              <textarea
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={isConfigured ? 'Zapytaj o cokolwiek' : 'Skonfiguruj klucz API'}
                rows={2}
                className={cn(
                  'w-full resize-none rounded-xl bg-panel-input-bg px-3 py-2 pr-10 text-sm leading-5',
                  'text-foreground placeholder:text-foreground/40 outline-none',
                )}
              />
              <button
                type="button"
                onClick={send}
                disabled={!canSend}
                title="Wyślij"
                className={cn(
                  'absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full',
                  'text-foreground-secondary hover:bg-surface-hover hover:text-ai',
                  'transition-colors duration-200 disabled:opacity-40 disabled:pointer-events-none',
                )}
              >
                <ArrowUp size={15} strokeWidth={2} />
              </button>
            </div>
          </div>
        </div>
      </Glass>
    </div>
  );
}
