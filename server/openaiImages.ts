import type { GeminiConfig } from './nanoBanana.js'
import {
  ImageProviderTimeout,
  normalizeGeminiBaseUrl,
  OPENAI_SITE,
  readBoundedJson,
} from './nanoBananaRequest.js'
import { portraitTimeoutMs, type PortraitImageSize } from '../src/types/portrait.js'

type Inline = { data: string; mimeType: string }
type ImageRequest = {
  model: string
  prompt: string
  references: Inline[]
  aspectRatio?: string
  imageSize?: PortraitImageSize
  transparent?: boolean
  signal?: AbortSignal
}

export class ImageApiError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message)
  }
}

// Exact aspect ratios matter for registering the generated character and separate layers.
function dimensions(ratio = '3:4', size: PortraitImageSize = '1K') {
  if (size === '8K') throw new ImageApiError('GPT Image 不支持 8K，请选择 1K 或 2K。', 400)
  const shapes: Record<string, [number, number]> = {
    '1:1': [1024, 2048],
    '2:3': [1024, 1536],
    '3:4': [960, 1536],
    '4:5': [1024, 1536],
  }
  if (!Object.hasOwn(shapes, ratio)) throw new ImageApiError('不支持的图片比例。', 400)
  const width = shapes[ratio][size === '2K' ? 1 : 0]
  const [w, h] = ratio.split(':').map(Number)
  return width + 'x' + (width * h) / w
}

export async function requestGptImage(cfg: GeminiConfig, options: ImageRequest): Promise<Inline[]> {
  const site = cfg.provider === 'openai' ? OPENAI_SITE : normalizeGeminiBaseUrl(cfg.baseUrl)
  const size = dimensions(options.aspectRatio, options.imageSize)
  const editing = options.references.length > 0
  const deadline = AbortSignal.timeout(portraitTimeoutMs(options.imageSize))
  const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline
  signal.throwIfAborted()
  const headers: Record<string, string> = { Authorization: 'Bearer ' + cfg.apiKey }
  const legacy = /(?:^|[/])gpt-image-2(?:-[0-9]{4}-[0-9]{2}-[0-9]{2})?$/i.test(options.model)
  const fields = {
    model: options.model,
    prompt: options.prompt,
    size,
    output_format: 'png',
    ...(options.transparent && !legacy ? { background: 'transparent' } : {}),
  }
  let body: FormData | string
  if (editing) {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    for (const [i, ref] of options.references.entries()) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(ref.mimeType) || !ref.data)
        throw new ImageApiError('参考图必须为 PNG、JPEG 或 WebP。', 400)
      let bytes: Uint8Array<ArrayBuffer>
      try {
        const binary = atob(ref.data)
        bytes = new Uint8Array(binary.length)
        for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j)
      } catch {
        throw new ImageApiError('参考图编码无效。', 400)
      }
      const image = new Blob([bytes], { type: ref.mimeType })
      form.append(
        options.references.length > 1 ? 'image[]' : 'image',
        image,
        'image-' + i + '.' + ref.mimeType.slice(6),
      )
    }
    body = form
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(fields)
  }
  try {
    const res = await (cfg.providerFetch ?? globalThis.fetch)(
      site + '/v1/images/' + (editing ? 'edits' : 'generations'),
      {
        method: 'POST',
        headers,
        body,
        signal,
        redirect: 'error',
      },
    )
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      const hint = [401, 403].includes(res.status)
        ? '请检查密钥、组织验证和模型权限。'
        : res.status === 429
          ? '请检查余额和速率限制。'
          : [400, 404, 422].includes(res.status)
            ? '请确认该模型可用，并检查尺寸、参考图及透明背景支持。'
            : '请核对供应商任务记录后再试。'
      throw new ImageApiError('GPT Image 请求失败（HTTP ' + res.status + '）。' + hint, res.status)
    }
    const payload = (await readBoundedJson(res, 64 * 1024 * 1024)) as { data?: { b64_json?: unknown }[] }
    const images: Inline[] = []
    for (const item of Array.isArray(payload?.data) ? payload.data : []) {
      const data = item?.b64_json
      if (typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) continue
      const mimeType = data.startsWith('iVBORw0KGgo')
        ? 'image/png'
        : data.startsWith('/9j/')
          ? 'image/jpeg'
          : data.startsWith('UklGR')
            ? 'image/webp'
            : ''
      if (mimeType) images.push({ data, mimeType })
    }
    if (!images.length) throw new ImageApiError('GPT Image 未返回有效的 Base64 图片，请检查接口和任务记录。')
    return images
  } catch (error) {
    options.signal?.throwIfAborted()
    if (deadline.aborted) throw new ImageProviderTimeout('GPT Image 请求超时，请先核对供应商任务记录。')
    if (error instanceof ImageApiError) throw error
    throw new ImageApiError('GPT Image 连接中断或响应无效，请先核对供应商任务记录。')
  }
}
