import { Copy, FolderOpen, Images, Trash } from '@phosphor-icons/react'
import { useI18n } from '../i18n'
import type { CardDocument, CardMeta } from './contracts'
import { Thumb } from './HoloWorkspace'
import { deleteCard, listCards, loadCard, saveCard } from './storage'
import './album.css'

type Props = {
  cards: CardMeta[]
  currentId: string
  working: boolean
  run: (action: () => Promise<unknown>) => Promise<void>
  onOpen: (card: CardDocument) => Promise<void>
  onImport: () => void
  onChange: (cards: CardMeta[]) => void
}

export function CardAlbum({ cards, currentId, working, run, onOpen, onImport, onChange }: Props) {
  const { tr: t, locale } = useI18n()
  const date = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const duplicate = t('复制', 'Duplicate')
  const remove = t('删除', 'Delete')

  function read(id: string, action: (doc: CardDocument) => Promise<void>) {
    return run(async () => {
      const card = await loadCard(id)
      if (!card) {
        onChange(await listCards())
        throw Error(t('找不到这张卡片。', 'This card is no longer available.'))
      }
      await action(card)
    })
  }

  return (
    <>
      <div className="hc-album-tools">
        <small role="status">
          {t(`共 ${cards.length} 张`, `${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`)}
        </small>
        <button disabled={working} onClick={onImport}>
          <FolderOpen />
          {t('打开工程 ZIP', 'Open project ZIP')}
        </button>
      </div>
      {!cards.length ? (
        <div className="hc-album-empty">
          <Images size={36} />
          <p>{t('保存后，卡片会出现在这里。', 'Saved cards appear here.')}</p>
        </div>
      ) : (
        <ul className="hc-album-grid" aria-busy={working}>
          {cards.map(({ id, title, thumbnail, updatedAt, landscape }) => {
            const name = title.trim() || t('未命名卡片', 'Untitled card')
            const current = id === currentId
            return (
              <li key={id} data-current={current}>
                <button
                  className="hc-album-open"
                  title={name}
                  aria-current={current}
                  disabled={working}
                  onClick={() => read(id, onOpen)}
                >
                  <span className="hc-album-cover" data-landscape={landscape}>
                    <Thumb blob={thumbnail} />
                  </span>
                  <span className="hc-album-name">{name}</span>
                </button>
                <div className="hc-album-actions">
                  <small>{current ? t('编辑中', 'Editing') : date.format(updatedAt)}</small>
                  <button
                    title={duplicate}
                    aria-label={`${duplicate} ${name}`}
                    disabled={working}
                    onClick={() =>
                      read(id, async (card) => {
                        const project = { ...card.project, id: crypto.randomUUID(), updatedAt: Date.now() }
                        await saveCard({ ...card, project }, thumbnail)
                        onChange(await listCards())
                      })
                    }
                  >
                    <Copy />
                  </button>
                  <button
                    className="hc-album-delete"
                    title={remove}
                    aria-label={`${remove} ${name}`}
                    disabled={working}
                    onClick={() =>
                      run(async () => {
                        if (!confirm(t(`从作品库删除「${name}」？`, `Delete “${name}” from My cards?`))) return
                        await deleteCard(id)
                        onChange(await listCards())
                      })
                    }
                  >
                    <Trash />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
