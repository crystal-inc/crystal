import type { JSX } from 'react';
import type { Copy } from '../content/i18n/copy-type';
import { ProviderMark, type ProviderMarkName } from './provider-marks';
import { SceneFrame } from './scene-frame';
import { ToolkitIcon, type ToolkitIconName } from './toolkit-icons';

type Row = Copy['toolkit']['rows'][number];

/** Each card of text's mark: the editor's own icon for the thing it tells,
 * or the marks of the providers whose plans the agent runs on. */
const NOTE_MARKS: Readonly<Record<string, readonly ProviderMarkName[]>> = {
  plan: ['claude', 'chatgpt'],
};

const NOTE_ICONS: Readonly<Record<string, ToolkitIconName>> = {
  components: 'Component',
  layout: 'Columns3',
  themes: 'Palette',
};

/**
 * What a tile shows: the editor itself, never a mock-up. The agent plays its
 * turn in the editor's chat, MCP the same turn from Claude Code's terminal.
 */
type Visual = { kind: 'window' } | { kind: 'terminal' };

/** The capabilities shown at work, in the grid's order; `wide` spans two of
 * its three columns. Every other row is told in a card of text: under a
 * tile that names it, else after the tiles. */
const TILES: readonly {
  id: string;
  visual: Visual;
  wide?: boolean;
  /** A capability told in a card of text beneath this one, in its column. */
  under?: string;
}[] = [
  { id: 'agent', visual: { kind: 'window' }, wide: true },
  // Beside the agent: MCP, and under it the AI you bring.
  { id: 'mcp', visual: { kind: 'terminal' }, under: 'plan' },
];

/**
 * "Everything you expect from a design tool", shown: every capability a card
 * of one frame, in one grid. What sets Crystal apart shows the editor at
 * work above its caption; the rest are told in cards of their own, under
 * its icon. A caption is the capability, then what it gives you.
 */
export function ToolkitTiles({
  copy,
  scenes,
}: {
  copy: Copy['toolkit'];
  scenes: Copy['agentSection'];
}): JSX.Element {
  const byId = new Map(copy.rows.map((row) => [row.id, row]));
  const tiled = new Set(
    TILES.flatMap((tile) => (tile.under ? [tile.id, tile.under] : [tile.id])),
  );
  const rest = copy.rows.filter((row) => !tiled.has(row.id));

  return (
    <ul className='toolkit-grid'>
      {TILES.map(({ id, visual, wide, under }) => {
        const row = byId.get(id);
        const below = under ? byId.get(under) : undefined;
        if (!row) return null;
        const tile = (
          <li
            className='toolkit-card toolkit-tile'
            data-tile={id}
            data-under={below ? '' : undefined}
            data-wide={wide ? '' : undefined}
            key={id}
          >
            <div className='toolkit-stage' data-visual={visual.kind}>
              <TileVisual
                agentAlt={copy.agentAlt}
                scenes={scenes}
                visual={visual}
              />
            </div>
            <Caption row={row} />
          </li>
        );
        if (!below) return tile;
        // The tile and the card under it share one cell, in two equal halves.
        return (
          <li className='toolkit-stack' key={id}>
            <ul>
              {tile}
              <Note below row={below} />
            </ul>
          </li>
        );
      })}
      {rest.map((row, index) => (
        <Note
          key={row.id}
          row={row}
          // The last card fills what its row of three leaves empty.
          span={index === rest.length - 1 ? 3 - (rest.length % 3 || 3) + 1 : 1}
        />
      ))}
    </ul>
  );
}

/** A capability told in text, under its icon. */
function Note({
  below,
  row,
  span = 1,
}: {
  below?: boolean;
  row: Row;
  /** Columns of the three it takes. */
  span?: number;
}): JSX.Element {
  return (
    <li
      className='toolkit-card toolkit-note'
      data-below={below ? '' : undefined}
      data-span={span > 1 ? span : undefined}
      data-row={row.id}
    >
      <NoteIcon id={row.id} />
      <Caption row={row} />
    </li>
  );
}

function Caption({ row }: { row: Row }): JSX.Element {
  return (
    <div className='toolkit-caption'>
      <h3>{row.capability}</h3>
      <p>{row.detail}</p>
    </div>
  );
}

/** The note's mark: the editor's icon for it, on a key of the editor's own
 * surface. */
function NoteIcon({ id }: { id: string }): JSX.Element {
  const marks = NOTE_MARKS[id];
  if (marks) return <ProviderField marks={marks} />;
  return (
    <span aria-hidden='true' className='toolkit-icon'>
      <ToolkitIcon name={NOTE_ICONS[id] ?? 'Check'} />
    </span>
  );
}

/** Keys in the providers' field: a fixed grid, so the marks sit on two of
 * them, at its centre (toolkit.css). */
const FIELD_KEYS = 8 * 5;

/**
 * The providers, as the card's ground: a field of the editor's blank keys
 * fading into the card, and on the middle two of them the providers' marks,
 * raised.
 */
function ProviderField({
  marks,
}: {
  marks: readonly ProviderMarkName[];
}): JSX.Element {
  return (
    <span aria-hidden='true' className='toolkit-providers'>
      <span className='toolkit-providers-field'>
        {Array.from({ length: FIELD_KEYS }, (_, index) => (
          <span key={index} />
        ))}
      </span>
      <span className='toolkit-providers-marks'>
        {marks.map((name) => (
          <span className='toolkit-provider' key={name}>
            <ProviderMark name={name} size={26} />
          </span>
        ))}
      </span>
    </span>
  );
}

function TileVisual({
  agentAlt,
  scenes,
  visual,
}: {
  agentAlt: string;
  scenes: Copy['agentSection'];
  visual: Visual;
}): JSX.Element {
  if (visual.kind === 'window')
    return (
      <SceneFrame
        className='toolkit-scene toolkit-window-scene'
        label={agentAlt}
        src='/scenes/agent-build.html'
        width={1280}
      />
    );
  return (
    <div className='toolkit-terminal'>
      <SceneFrame
        className='toolkit-scene toolkit-terminal-scene'
        label={scenes.terminal.alt}
        segment='mcp'
        src='/scenes/agent-turn.html?view=terminal'
        width={563}
      />
    </div>
  );
}
