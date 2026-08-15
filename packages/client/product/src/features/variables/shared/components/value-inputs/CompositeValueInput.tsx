import { useState } from 'react';
import type { TokenCompositeField, TokenType } from '@repo/engine/tokens';
import { ChevronDown, ChevronRight, Plus, Trash2 } from '@repo/ui-kit/icons';
import {
  compositeCardinality,
  compositeFieldsOf,
  defaultCompositeFieldSource,
} from '../../domain/tokenAuthoring';
import { CompositeFieldInput } from './CompositeFieldInput';

/** One composite entry: a registry field key → its authored source. */
export type CompositeEntry = Readonly<Record<string, string>>;

export interface CompositeValue {
  readonly type: TokenType;
  /** A whole-composite reference — the value is one `{path}`, not parts. */
  readonly source?: string;
  readonly parts?: CompositeEntry | readonly CompositeEntry[];
}

interface CompositeValueInputProps {
  value: CompositeValue;
  onChange: (value: CompositeValue) => void;
}

/**
 * THE composite Token editor — one component for every composite registry type.
 *
 * Which fields exist, which control authors each of them and whether the value
 * carries one entry or a list all come from `TokenTypeSummary.value`, so
 * Typography, Border and Box Shadow are one editor rather than three
 * hand-maintained field lists that can each drift from §9 separately. Nothing
 * here knows the name of a composite type.
 */
export function CompositeValueInput({
  value,
  onChange,
}: CompositeValueInputProps) {
  const fields = compositeFieldsOf(value.type);

  // A whole-composite reference is a different act from filling in parts: the
  // Token IS another Token. One source input, as before.
  if (value.source !== undefined) {
    return (
      <input
        aria-label='Reference'
        className='h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono'
        value={value.source}
        onChange={(event) =>
          onChange({ type: value.type, source: event.target.value })
        }
        placeholder='{token.reference}'
      />
    );
  }

  const many = compositeCardinality(value.type) === 'one-or-many';
  const entries = normalizeEntries(value.parts, fields);

  function commit(next: readonly CompositeEntry[]) {
    onChange({
      type: value.type,
      parts: many && next.length !== 1 ? next : (next[0] ?? {}),
    });
  }

  if (!many) {
    return (
      <div className='flex flex-col gap-1.5'>
        <EntryFields
          fields={fields}
          entry={entries[0] ?? {}}
          onChange={(entry) => commit([entry])}
        />
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-1.5'>
      {entries.map((entry, index) => (
        <CollapsibleEntry
          // Entries are positional in the stored list and carry no identity of
          // their own, so the index IS the key.
          key={index}
          index={index}
          fields={fields}
          entry={entry}
          canRemove={entries.length > 1}
          onChange={(next) =>
            commit(entries.map((item, i) => (i === index ? next : item)))
          }
          onRemove={() => {
            const remaining = entries.filter((_, i) => i !== index);
            commit(
              remaining.length > 0 ? remaining : [defaultEntry(fields)],
            );
          }}
        />
      ))}
      <button
        type='button'
        className='flex items-center gap-1 text-caption text-[var(--foreground-muted)] hover:text-[var(--foreground)] self-start'
        onClick={() => commit([...entries, defaultEntry(fields)])}
      >
        <Plus aria-hidden='true' size={10} />
        Add entry
      </button>
    </div>
  );
}

function EntryFields({
  fields,
  entry,
  onChange,
  labelWidth,
}: {
  fields: readonly TokenCompositeField[];
  entry: CompositeEntry;
  onChange: (entry: CompositeEntry) => void;
  labelWidth?: string;
}) {
  return (
    <>
      {fields.map((field) => (
        <CompositeFieldInput
          key={field.key}
          field={field}
          source={entry[field.key] ?? ''}
          {...(labelWidth ? { labelWidth } : {})}
          onChange={(source) => {
            const next = { ...entry };
            // §9: a part the author left empty is ABSENT, not empty — an
            // optional field cleared to nothing must not persist a phantom.
            if (source === '' && !field.required) delete next[field.key];
            else next[field.key] = source;
            onChange(next);
          }}
        />
      ))}
    </>
  );
}

function CollapsibleEntry({
  index,
  fields,
  entry,
  canRemove,
  onChange,
  onRemove,
}: {
  index: number;
  fields: readonly TokenCompositeField[];
  entry: CompositeEntry;
  canRemove: boolean;
  onChange: (entry: CompositeEntry) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const title = `Entry ${index + 1}`;

  return (
    <div className='border border-[var(--panel-separator)] rounded-md overflow-hidden'>
      <div className='flex items-center gap-1 px-2 py-1 bg-[var(--panel-input-bg)]'>
        <button
          type='button'
          aria-expanded={expanded}
          className='flex flex-1 items-center gap-1 text-caption text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDown aria-hidden='true' size={12} />
          ) : (
            <ChevronRight aria-hidden='true' size={12} />
          )}
          <span className='flex-1 text-left'>{title}</span>
        </button>
        {canRemove ? (
          <button
            type='button'
            aria-label={`Remove ${title.toLowerCase()}`}
            className='text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            onClick={onRemove}
          >
            <Trash2 aria-hidden='true' size={10} />
          </button>
        ) : null}
      </div>
      {expanded ? (
        <div className='flex flex-col gap-1.5 p-2'>
          <EntryFields
            fields={fields}
            entry={entry}
            onChange={onChange}
            labelWidth='w-16'
          />
        </div>
      ) : null}
    </div>
  );
}

/** Every required field at its registry default; optional fields stay absent. */
function defaultEntry(fields: readonly TokenCompositeField[]): CompositeEntry {
  const entry: Record<string, string> = {};
  for (const field of fields) {
    if (field.required) entry[field.key] = defaultCompositeFieldSource(field);
  }
  return entry;
}

/** The stored parts as a list, whatever cardinality they were written with. */
function normalizeEntries(
  parts: CompositeValue['parts'],
  fields: readonly TokenCompositeField[],
): readonly CompositeEntry[] {
  if (parts === undefined) return [defaultEntry(fields)];
  if (Array.isArray(parts)) {
    return parts.length > 0 ? parts : [defaultEntry(fields)];
  }
  return [parts as CompositeEntry];
}
