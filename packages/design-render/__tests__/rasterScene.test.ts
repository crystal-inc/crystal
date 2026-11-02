import { describe, expect, it } from 'vitest'
import { parse } from '@repo/crystal-format'
import { buildRasterScene, sceneImageExtents } from '../src/rasterScene'

async function extentsOf(body: string) {
  const parsed = parse(`<Crystal version="1">\n  <Page id="p1" name="Home">\n${body}\n  </Page>\n</Crystal>`, { mode: 'strict' })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics))
  const built = await buildRasterScene(parsed.doc, { pageId: 'p1', rootIds: [], maxNodes: 100 })
  if (!built.ok) throw new Error(built.detail)
  try {
    return sceneImageExtents(built.scene.graph)
  } finally {
    await built.scene.dispose()
  }
}

describe('sceneImageExtents', () => {
  it('is the largest world box any use draws the whole image over, through ancestors', async () => {
    const extents = await extentsOf(`
    <Frame id="f" x={100} y={100} w={400} h={400}>
      <Image id="a" x={0} y={0} w={120} h={80} src="shared" fit="cover" />
    </Frame>
    <Image id="b" x={0} y={600} w={60} h={200} src="shared" fit="contain" />
    <Rect id="r" x={0} y={900} w={300} h={50} fill={[{"paint":{"type":"image","imageHash":"paint","scaleMode":"fill"},"opacity":1,"visible":true}]} />`)
    expect(extents.get('shared')).toEqual({ width: 120, height: 200 })
    expect(extents.get('paint')).toEqual({ width: 300, height: 50 })
  })

  it('scales a crop up by the share of the source it samples', async () => {
    const extents = await extentsOf(`<Image id="a" x={0} y={0} w={100} h={100} src="cropped" fit="crop" crop={[0.25,0,0.5,0,0.5,0]} />`)
    expect(extents.get('cropped')).toEqual({ width: 400, height: 200 })
  })

  it('keeps every source pixel of a tile and of an image a component draws', async () => {
    const extents = await extentsOf(`
    <Image id="t" x={0} y={0} w={100} h={100} src="tiled" fit="tile" />
    <ComponentSet id="set" x={500} y={0} w={200} h={200} fill={[]} defaultVariant="v" axes={[]}>
      <Variant id="v" x={0} y={0} w={200} h={200} variant={{}}>
        <Image id="i" x={0} y={0} w={50} h={50} src="component" fit="cover" />
      </Variant>
    </ComponentSet>`)
    expect(extents.get('tiled')).toBeNull()
    expect(extents.get('component')).toBeNull()
  })
})
