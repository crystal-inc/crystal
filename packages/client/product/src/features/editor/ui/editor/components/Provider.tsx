import type { ReactNode } from 'react'
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext'
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard'
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo'
import { usePageChangeExitEditing } from '@/features/editor/core/workspace/usePageChangeExitEditing'
import { useDuplicateKeyboard } from '@/features/editor/core/workspace/useDuplicateKeyboard'
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts'

/** Installs editor-wide workspace and keyboard hooks. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const doc = useWorkspaceDoc()
  useUndoKeyboard(doc)
  useUndoSelectionSidecar(doc)
  usePageChangeExitEditing()
  useDuplicateKeyboard()
  useSelectionShortcuts()

  return children
}
