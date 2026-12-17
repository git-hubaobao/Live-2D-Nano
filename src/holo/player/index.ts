import { createCardRenderer } from '../render'
import { flippedView, initialView, localView } from '../render/layout'
import { readPlayerData } from './data'
;(() => {
  async function start() {
    const root = document.getElementById('holo-root')
    if (!root) return
    const zh = (document.documentElement.lang || navigator.language).toLowerCase().startsWith('zh')
    const label = (cn: string, en: string) => (zh ? cn : en)
    const controller = new AbortController()
    const { signal } = controller
    const status = document.createElement('div')
    status.setAttribute('role', 'status')
    status.textContent = label('正在加载卡片…', 'Loading card…')
    status.style.cssText = 'font-size:13px;text-align:center;color:#c5d1ed;min-height:1.4em;padding:0 12px'
    document.documentElement.style.height = '100%'
    document.body.style.cssText = 'margin:0;height:100%;background:#0a1020;color:#f5f7ff'
    root.style.cssText = [
      'height:100%',
      'height:100dvh',
      'width:100%',
      'box-sizing:border-box',
      'display:grid',
      'grid-template-rows:minmax(0,1fr) auto auto',
      'gap:8px',
      'padding:12px 8px max(16px,env(safe-area-inset-bottom))',
      'background:radial-gradient(ellipse at 50% 42%,#263554 0%,#111b30 48%,#090e1b 100%)',
      'font-family:system-ui,sans-serif',
      'overflow:hidden',
    ].join(';')
    const stage = document.createElement('div')
    stage.style.cssText = 'min-width:0;min-height:0;position:relative'
    const canvas = document.createElement('canvas')
    canvas.id = 'holo-canvas'
    canvas.tabIndex = 0
    canvas.style.cssText =
      'display:block;position:absolute;inset:0;width:100%;height:100%;cursor:grab;outline-offset:-3px'
    canvas.setAttribute(
      'aria-label',
      label('全息卡片，方向键倾斜，F 翻面，R 复位', 'Holographic card. Arrow keys tilt, F flips, R resets.'),
    )
    stage.append(canvas)
    const controls = document.createElement('div')
    controls.style.cssText = 'display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap'
    controls.setAttribute('role', 'group')
    controls.setAttribute('aria-label', label('卡片控制', 'Card controls'))
    root.replaceChildren(stage, status, controls)
    root.dataset.ready = 'false'
    let view = initialView()
    let renderer: ReturnType<typeof createCardRenderer> | undefined
    let observer: ResizeObserver | undefined
    let backend = ''
    let warning = ''
    let ready = false

    function button(id: string, text: string, action: () => void) {
      const element = document.createElement('button')
      element.type = 'button'
      element.id = id
      element.textContent = text
      element.disabled = true
      element.style.cssText = [
        'border:1px solid #a9bee04d',
        'border-radius:12px',
        'background:#263650',
        'color:#f4f7ff',
        'font:500 14px system-ui,sans-serif',
        'min-width:40px',
        'min-height:42px',
        'padding:8px clamp(6px, calc(5vw - 12px), 13px)',
        'cursor:pointer',
        'touch-action:manipulation',
      ].join(';')
      element.addEventListener('click', action, { signal })
      controls.append(element)
      return element
    }

    const auto = button('auto', label('自动旋转', 'Auto'), () => renderer?.setView({ auto: !view.auto }))
    const flip = button('flip', label('翻面', 'Flip'), () =>
      renderer?.setView({ ...flippedView(view), expanded: false }),
    )
    const expand = button('expand', label('展开图层', 'Expand layers'), () =>
      renderer?.setView({ expanded: !view.expanded }),
    )
    const minus = button('zoom-out', '−', () => renderer?.setView({ zoom: view.zoom / 1.12 }))
    const plus = button('zoom-in', '+', () => renderer?.setView({ zoom: view.zoom * 1.12 }))
    const reset = button('reset', label('复位', 'Reset'), () =>
      renderer?.setView({ ...initialView(), expanded: false }),
    )
    minus.setAttribute('aria-label', label('缩小', 'Zoom out'))
    plus.setAttribute('aria-label', label('放大', 'Zoom in'))

    function update() {
      const back = localView(view).z < 0
      root!.dataset.side = back ? 'back' : 'front'
      root!.dataset.backend = backend
      root!.dataset.ready = String(ready)
      auto.disabled = !ready || backend !== 'webgl'
      expand.disabled = auto.disabled
      expand.setAttribute('aria-pressed', String(!!view.expanded))
      expand.textContent = view.expanded ? label('合拢图层', 'Collapse') : label('展开图层', 'Expand layers')
      auto.setAttribute('aria-pressed', String(view.auto))
      auto.textContent = view.auto ? label('暂停', 'Pause') : label('自动旋转', 'Auto')
      auto.style.background = view.auto ? '#4c6492' : '#263650'
      flip.setAttribute('aria-pressed', String(back))
      for (const control of [flip, minus, plus, reset]) control.disabled = !ready
      if (ready)
        status.textContent =
          warning || label('拖动倾斜 · 滚轮或双指缩放', 'Drag to tilt · Scroll or pinch to zoom')
    }

    function resize() {
      renderer?.resize(stage.clientWidth, stage.clientHeight, window.devicePixelRatio || 1)
    }

    function dispose() {
      controller.abort()
      observer?.disconnect()
      renderer?.dispose()
      renderer = undefined
    }
    window.addEventListener(
      'pagehide',
      (event) => {
        if (!event.persisted) dispose()
      },
      { signal },
    )
    try {
      const script = document.querySelector<HTMLScriptElement>('script#holo-data')
      if (!script?.textContent) throw new Error('Missing card data')
      const { project, assets } = readPlayerData(script.textContent)
      document.title = project.title || label('全息卡片', 'Holographic card')
      renderer = createCardRenderer(canvas, {
        onViewChange(next) {
          const changed =
            view.auto !== next.auto ||
            view.expanded !== next.expanded ||
            localView(view).z < 0 !== localView(next).z < 0
          view = next
          if (changed) update()
        },
        onStatus(next, message) {
          backend = next
          warning = message ?? ''
          update()
        },
      })
      observer = new ResizeObserver(resize)
      observer.observe(stage)
      window.addEventListener('resize', resize, { signal })
      resize()
      await renderer.setProject(project, assets)
      if (signal.aborted) return
      ready = true
      update()
    } catch {
      dispose()
      root.dataset.ready = 'false'
      status.setAttribute('role', 'alert')
      status.textContent = label(
        '无法打开卡片，请检查内嵌素材。',
        'Unable to open this card. Check the embedded images.',
      )
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        void start()
      },
      { once: true },
    )
  } else void start()
})()
