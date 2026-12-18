import type { AssetMap, CardDocument, CardProjectV1 } from '../contracts'

import { layerRoles, validSignatureFields } from '../contracts'

function readImage(value: unknown) {
  if (typeof value !== 'string') throw new Error('Missing embedded image')
  const comma = value.indexOf(',')
  const header = /^data:(image\/(?:png|jpeg|webp));base64$/i.exec(value.slice(0, comma))
  if (!header || comma < 0 || value.length > 67108864) throw new Error('Invalid embedded image')
  const binary = atob(value.slice(comma + 1))
  if (!binary.length) throw new Error('Empty embedded image')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: header[1].toLowerCase() })
}

export function readPlayerData(json: string): CardDocument {
  const value = JSON.parse(json) as { project: CardProjectV1; assets: Record<string, unknown> }
  const p = value?.project
  if (
    !p ||
    p.schemaVersion !== 1 ||
    p.mode !== 'holographic' ||
    !Number.isInteger(p.width) ||
    !Number.isInteger(p.height) ||
    p.width < 1 ||
    p.height < 1 ||
    p.width > 16384 ||
    p.height > 16384 ||
    !Array.isArray(p.layers) ||
    p.layers.length > 128 ||
    !p.effects ||
    !value.assets ||
    typeof value.assets !== 'object' ||
    typeof p.title !== 'string'
  ) {
    throw new Error('Invalid embedded card')
  }
  const assets: AssetMap = Object.create(null)
  let total = 0
  for (const layer of p.layers) {
    if (
      !layer ||
      !layerRoles.includes(layer.role) ||
      !validSignatureFields(layer) ||
      typeof layer.assetId !== 'string' ||
      typeof layer.visible !== 'boolean' ||
      ![layer.x, layer.y, layer.scale, layer.opacity, layer.depth].every(Number.isFinite)
    ) {
      throw new Error('Invalid embedded layer')
    }
    if (!layer.visible || Object.hasOwn(assets, layer.assetId)) continue
    if (!Object.hasOwn(value.assets, layer.assetId)) throw new Error('Missing embedded image')
    const blob = readImage(value.assets[layer.assetId])
    total += blob.size
    if (total > 134217728) throw new Error('Embedded images exceed the player memory limit')
    assets[layer.assetId] = blob
  }
  return { project: p, assets }
}
