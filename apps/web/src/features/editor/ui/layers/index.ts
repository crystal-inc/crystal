import { LayersProvider } from './components/Provider'
import { LayersTree } from './components/Tree'
import { LayersRow } from './components/Row'
import { LayersDragRow } from './components/DragRow'
import { LayersPages } from './components/Pages'
import { LayersAddPageButton } from './components/AddPageButton'
import { LayersAssetsPlaceholder } from './components/AssetsPlaceholder'

export const Layers = {
  Provider: LayersProvider,
  Tree: LayersTree,
  Row: LayersRow,
  DragRow: LayersDragRow,
  Pages: LayersPages,
  AddPageButton: LayersAddPageButton,
  AssetsPlaceholder: LayersAssetsPlaceholder,
} as const
