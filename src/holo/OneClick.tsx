import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { prepareAssets } from './assets'
import { assembleCard, generatePart, stages, type Parts, type Stage } from './complete'
import type { CardDocument } from './contracts'
import { Thumb } from './HoloWorkspace'

export function OneClick({
  enabled,
  open,
  complete,
  busy,
}: {
  enabled: boolean
  open: boolean
  complete: (card: CardDocument, preview: Blob, signal: AbortSignal) => Promise<void>
  busy: (value: boolean) => void
}) {
  const { tr: t } = useI18n()
  const [file, setFile] = useState<File>()
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState<'1K' | '2K'>('1K')
  const [parts, setParts] = useState<Parts>({})
  const [step, setStep] = useState<Stage | 'assemble'>()
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const labels = {
    artwork: t('设计卡面', 'Design'),
    subject: t('分离人物', 'Cutout'),
    background: t('补全背景', 'Scene'),
    back: t('绘制卡背', 'Reverse'),
    assemble: t('合成新卡', 'Assemble'),
  }
  const remaining = stages.filter((key) => !parts[key]).length
  useEffect(() => {
    if (!open) controller.current?.abort()
    return () => controller.current?.abort()
  }, [open])

  function reset() {
    setParts({})
    setError('')
  }
  async function create() {
    if (!file || controller.current) return
    const ac = new AbortController()
    controller.current = ac
    busy(true)
    const { signal } = ac
    const done = { ...parts }
    let current: keyof typeof labels = 'artwork'
    setStep(current)
    setError('')
    try {
      const source = await prepareAssets(file)
      if (source.alpha === 'empty') throw Error(t('所选图片完全透明', 'Empty image'))
      for (const stage of stages) {
        if (done[stage]) continue
        signal.throwIfAborted()
        current = stage
        setStep(stage)
        const reference = stage === 'artwork' ? source.blob : done.artwork!.blob
        done[stage] = await generatePart(stage, reference, prompt, size, signal)
        setParts({ ...done })
      }
      current = 'assemble'
      setStep(current)
      signal.throwIfAborted()
      const { card, preview } = await assembleCard(
        done,
        title.trim() || t('限定收藏', 'Limited Edition'),
        prompt,
      )
      signal.throwIfAborted()
      await complete(card, preview, signal)
      reset()
      setFile(undefined)
      setTitle('')
      setPrompt('')
    } catch (err) {
      setError(
        labels[current] +
          ' · ' +
          (signal.aborted ? t('已取消，已发送的请求可能计费', 'Cancelled. Charges may apply') : String(err)),
      )
    } finally {
      controller.current = null
      setStep(undefined)
      busy(false)
    }
  }
  const tooLarge = file && file.size > 16 * 1024 * 1024
  return (
    <div className="ai hc-complete">
      <fieldset disabled={!!step} className="ai">
        <label className="hc-reference">
          {file && !tooLarge ? <Thumb blob={file} /> : null}
          <span>
            <strong>{file ? file.name : t('选择一张角色图', 'Choose a character image')}</strong>
            <small>
              {t(
                '真人照或卡通立绘 · PNG / JPG / WebP · 最大 16 MiB',
                'Photo or illustration · PNG / JPG / WebP · 16 MiB max',
              )}
            </small>
          </span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label={t('选择角色图', 'Character image')}
            onChange={(e) => {
              const image = e.target.files?.[0]
              if (!image) return
              reset()
              setFile(image)
              e.target.value = ''
            }}
          />
        </label>
        {tooLarge && (
          <p role="alert">{t('图片超过 16 MiB，请先压缩', 'Compress the image to 16 MiB or less')}</p>
        )}
        <div className="hc-row">
          <label>
            {t('卡名（可选）', 'Card title (optional)')}
            <input
              maxLength={40}
              placeholder={t('限定收藏', 'Limited Edition')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            {t('分辨率', 'Resolution')}
            <select
              value={size}
              onChange={(e) => {
                reset()
                setSize(e.target.value as '1K' | '2K')
              }}
            >
              <option>1K</option>
              <option>2K</option>
            </select>
          </label>
        </div>
        <label>
          {t('画面要求（可选）', 'Art direction (optional)')}
          <textarea
            rows={2}
            maxLength={3000}
            value={prompt}
            placeholder={t(
              '留空由 AI 设计，或描述场景、服装和光线',
              'Leave blank for automatic art direction',
            )}
            onChange={(e) => {
              reset()
              setPrompt(e.target.value)
            }}
          />
        </label>
      </fieldset>
      <div className="hc-steps" aria-live="polite">
        {stages.map((key, i) => (
          <div key={key} data-active={step === key}>
            {parts[key] ? <Thumb blob={parts[key]!.blob} /> : <span>0{i + 1}</span>}
            <small>{labels[key]}</small>
          </div>
        ))}
      </div>
      <small>
        {t(
          '角色图会发送给上方模型。AI 重新构图、拆层并设计同主题卡背，应用在本地添加装饰框、轮廓和文字，保存为新卡。',
          'The model receives your reference and designs the front, layers and matching reverse. The frame, outlines and type are added locally. Saved as a new card.',
        )}
      </small>
      {error && <p role="alert">{error}</p>}
      {step ? (
        <button onClick={() => controller.current?.abort()}>
          {labels[step]}… · {t('取消（关闭面板也会取消）', 'Cancel (closing also cancels)')}
        </button>
      ) : (
        <>
          {remaining < 4 && (
            <div className="hc-row">
              <small>
                {t(
                  '已保留本次完成的素材。更换图片、画面要求或分辨率会重置进度。',
                  'Completed steps kept in this session. Changing image, brief or size resets progress.',
                )}
              </small>
              <button onClick={reset}>{t('重新开始', 'Start over')}</button>
            </div>
          )}
          <button
            className="primary"
            disabled={!file || !!tooLarge || (remaining > 0 && !enabled)}
            onClick={create}
          >
            {remaining === 4 ? t('一键生成整卡', 'Create card') : t('继续制卡', 'Resume')}
            {remaining > 0 &&
              t(' · ' + remaining + ' 次请求，可能计费', ' · ' + remaining + ' billable requests')}
          </button>
        </>
      )}
    </div>
  )
}
