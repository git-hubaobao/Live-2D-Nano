import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { checkApiHealth, runCardJob, type ApiHealth } from '../services/api'
import { prepareAssets } from './assets'
import type { CardDocument, CardJobInput, LayerRole, PreparedAsset } from './contracts'
import { isGptImage, supportsImageModel } from '../types/portrait'
import { Thumb } from './HoloWorkspace'
import { OneClick } from './OneClick'
import { encode } from './complete'

type Candidate = { asset: PreparedAsset; role?: LayerRole }
type Batch = {
  id: string
  revision: number
  title: string
  job: string
  images: Candidate[]
  warnings: string[]
}

export function AiPanel({
  complete,
  doc,
  open,
  settings,
  inspect,
}: {
  doc: CardDocument
  open: boolean
  settings: () => void
  inspect: (image: Blob, role?: LayerRole) => void
  complete: (card: CardDocument, preview: Blob, signal: AbortSignal) => Promise<void>
}) {
  const { tr: t } = useI18n()
  const [api, setApi] = useState<ApiHealth>()
  const [prompt, setPrompt] = useState('')
  const [operation, setOperation] = useState<CardJobInput['operation']>('artwork')
  const [imageSize, setSize] = useState<'1K' | '2K'>('1K')
  const [source, setSource] = useState<Blob>()
  const [history, setHistory] = useState<Batch[]>([])
  const [loading, setLoading] = useState(false)
  const [automatic, setAutomatic] = useState(true)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const ready = Boolean(api?.hasKey && supportsImageModel(api.provider, api.imageModel))
  const gptSplit = isGptImage(api?.imageModel) && operation === 'split'
  const needsImage = operation === 'split' || operation === 'subject' || operation === 'back'
  const large = !!source && source.size > 16 * 1024 * 1024
  const labels = {
    artwork: t('生成插画', 'Artwork'),
    split: t('拆分图层', 'Split layers'),
    background: t('生成背景', 'Background'),
    subject: t('提取主体', 'Extract subject'),
    back: t('设计卡背', 'Design reverse'),
  }
  useEffect(() => {
    if (!open) return
    let current = true
    setApi(undefined)
    checkApiHealth()
      .then((value) => {
        if (current) setApi(value)
      })
      .catch(() => {
        if (current) setError(t('无法读取设置', 'Settings unavailable'))
      })
    return () => {
      current = false
    }
  }, [open])
  useEffect(() => () => controller.current?.abort(), [])

  async function generate() {
    if (controller.current) return
    const ac = new AbortController()
    controller.current = ac
    setLoading(true)
    setError('')
    const { id, revision, title } = doc.project
    try {
      const job = crypto.randomUUID()
      const input = {
        jobId: job,
        prompt,
        imageSize,
        aspectRatio: '2:3' as const,
        sourceImage: source ? await encode(source) : undefined,
      }
      const result = await runCardJob({ ...input, operation: gptSplit ? 'subject' : operation }, ac.signal)
      if (gptSplit) {
        // GPT Image variants are alternatives. Request each semantic layer explicitly.
        try {
          const background = await runCardJob(
            {
              ...input,
              operation: 'background',
              jobId: crypto.randomUUID(),
              prompt: prompt.trim() || 'Reconstruct the empty background of this exact scene.',
            },
            ac.signal,
          )
          result.images.unshift(...background.images)
          result.warnings.push(...background.warnings)
        } catch (error) {
          ac.signal.throwIfAborted()
          result.warnings.push(String(error))
        }
      }
      const images: Candidate[] = []
      const warnings = [...result.warnings]
      for (const image of result.images) {
        ac.signal.throwIfAborted()
        try {
          const asset = await prepareAssets(await (await fetch(image.dataUrl)).blob())
          if (
            asset.alpha === 'empty' ||
            (image.role === 'subject' && asset.alpha === 'opaque') ||
            (image.role === 'background' && asset.alpha !== 'opaque')
          )
            warnings.push(t('请检查透明通道与背景覆盖', 'Check alpha and background coverage'))
          if (
            images.length &&
            (asset.width !== images[0].asset.width || asset.height !== images[0].asset.height)
          )
            warnings.push(t('画布大小不同，请检查对齐', 'Different sizes. Check alignment'))
          images.push({ asset, role: image.role === 'artwork' ? undefined : image.role })
        } catch {
          warnings.push(t('一张候选图无法解码', 'One image could not be decoded'))
        }
      }
      ac.signal.throwIfAborted()
      setHistory((list) =>
        [{ id, revision, title, job, images, warnings: [...new Set(warnings)] }, ...list].slice(0, 6),
      )
    } catch (err) {
      setError(
        ac.signal.aborted ? t('已取消，供应商仍可能计费', 'Cancelled. Charges may still apply') : String(err),
      )
    } finally {
      controller.current = null
      setLoading(false)
    }
  }
  async function upload(file: Blob) {
    try {
      setError('')
      setSource((await prepareAssets(file)).blob)
    } catch (err) {
      setError(String(err))
    }
  }
  async function compress(blob: Blob) {
    const bitmap = await createImageBitmap(blob)
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    canvas.toBlob(
      (b) => (b ? setSource(b) : setError(t('压缩失败', 'Compression failed'))),
      'image/webp',
      0.93,
    )
  }
  return (
    <div className="ai">
      <div className="hc-row">
        <small>
          {api?.provider} · {api?.imageModel}
        </small>
        <button disabled={making} onClick={settings}>
          {t('API 设置', 'API Settings')}
        </button>
      </div>
      <div className="hc-tabs">
        <button aria-pressed={automatic} disabled={loading} onClick={() => setAutomatic(true)}>
          {t('一键制卡', 'Full card')}
        </button>
        <button aria-pressed={!automatic} disabled={making} onClick={() => setAutomatic(false)}>
          {t('分步生成', 'Individual steps')}
        </button>
      </div>
      {api?.hasKey && !ready && (
        <p>{t('请在 API 设置中选择可用的图像模型', 'Select an image model in API settings')}</p>
      )}
      {!api?.hasKey && <p>{t('请先配置 API Key', 'Configure your API key first')}</p>}
      <div hidden={!automatic}>
        <OneClick enabled={ready} open={open && automatic} complete={complete} busy={setMaking} />
      </div>
      {!automatic && (
        <>
          <fieldset disabled={loading} className="ai">
            <div className="hc-row">
              <select
                aria-label={t('生成步骤', 'Operation')}
                value={operation}
                onChange={(e) => setOperation(e.target.value as typeof operation)}
              >
                {Object.entries(labels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('分辨率', 'Resolution')}
                value={imageSize}
                onChange={(e) => setSize(e.target.value as typeof imageSize)}
              >
                <option>1K</option>
                <option>2K</option>
              </select>
            </div>
            <textarea
              maxLength={4000}
              value={prompt}
              placeholder={
                needsImage ? t('补充要求（可选）', 'Notes (optional)') : t('描述画面', 'Describe the artwork')
              }
              onChange={(e) => setPrompt(e.target.value)}
            />
            <label>
              {t('发送给模型的图片', 'Image sent to model')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void upload(f)
                  e.target.value = ''
                }}
              />
            </label>
            {source && (
              <div className="hc-row">
                <Thumb blob={source} />
                <small>{(source.size / 1048576).toFixed(1)} MiB</small>
                <button onClick={() => void compress(source).catch((e) => setError(String(e)))}>
                  {t('压缩', 'Compress')}
                </button>
                <button onClick={() => setSource(undefined)}>{t('移除', 'Remove')}</button>
              </div>
            )}
            {large && <p>{t('超过 16 MiB，请先压缩', 'Over 16 MiB. Compress before sending.')}</p>}
          </fieldset>
          <p>
            {t(
              gptSplit
                ? 'GPT Image 将分别提取人物、重建背景，共 2 次请求，可能计费。'
                : '每次仅提交所选步骤，可能计费。取消不保证退款。',
              gptSplit
                ? 'GPT Image uses 2 potentially billable requests for subject and background.'
                : 'One step per request. Charges may apply even if cancelled.',
            )}
          </p>
          {loading ? (
            <button onClick={() => controller.current?.abort()}>
              {t('生成中 · 取消', 'Generating · Cancel')}
            </button>
          ) : (
            <button
              className="primary"
              disabled={!ready || large || (needsImage ? !source : !prompt.trim())}
              onClick={generate}
            >
              {labels[operation]}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!automatic &&
        history.map((batch) => (
          <div key={batch.job} className="ai">
            <h2>
              {batch.title} · v{batch.revision}{' '}
              {batch.id !== doc.project.id || batch.revision !== doc.project.revision
                ? t('（其他版本）', '(Earlier version)')
                : ''}
            </h2>
            {batch.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
            {batch.images.map(({ asset, role }, i) => (
              <div key={i}>
                <figure>
                  <Thumb blob={asset.blob} />
                </figure>
                <small>
                  {asset.width} × {asset.height} · {asset.alpha} · {role ?? 'artwork'}
                </small>
                <div className="hc-row">
                  <button disabled={asset.alpha === 'empty'} onClick={() => inspect(asset.blob, role)}>
                    {t('分配图层', 'Assign layer')}
                  </button>
                  <button
                    disabled={loading || asset.alpha === 'empty'}
                    onClick={() => {
                      setSource(asset.blob)
                      setOperation('split')
                    }}
                  >
                    {t('用作拆层源图', 'Use as split input')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ))}
    </div>
  )
}
