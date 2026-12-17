import type { CardRenderer, CardRendererOptions, CardView } from '../contracts'
import { composite, prepareArtwork, surface } from './art'
import type { Artwork } from './art'
import { CardGPU } from './gpu'
import { changeView, clamp, expandedView, exportSize, initialView, localView, viewKey } from './layout'

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))), 'image/png')
  })
}

export function createCardRenderer(
  canvas: HTMLCanvasElement,
  options: CardRendererOptions = {},
): CardRenderer {
  let gpu: CardGPU | undefined
  let gl: WebGL2RenderingContext | null = null
  let art: Artwork | undefined
  let view = initialView()
  let folded: CardView | undefined
  let pose = view
  let spread = 0
  let tween: { from: CardView; start: number; spread: number } | undefined
  let disposed = false
  let generation = 0
  let frame = 0,
    last = 0,
    elapsed = 0,
    draws = 0
  let width = 1,
    height = 1,
    dpr = 1
  let status: 'webgl' | 'fallback' | 'lost' = 'fallback'
  const lowPower = !!options.lowPower
  const samples: number[] = []
  const pointers = new Map<number, { x: number; y: number }>()
  const events = new AbortController()
  const { signal } = events
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const original = {
    tab: canvas.getAttribute('tabindex'),
    touch: canvas.style.touchAction,
    background: canvas.style.backgroundImage,
    size: canvas.style.backgroundSize,
    repeat: canvas.style.backgroundRepeat,
  }
  if (canvas.tabIndex < 0) canvas.tabIndex = 0
  canvas.style.touchAction = 'none'

  function report(next: typeof status, message?: string) {
    status = next
    options.onStatus?.(next, message)
  }

  function restoreStyle() {
    canvas.style.backgroundImage = original.background
    canvas.style.backgroundSize = original.size
    canvas.style.backgroundRepeat = original.repeat
  }

  function initialize() {
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: !lowPower,
        premultipliedAlpha: true,
        powerPreference: lowPower ? 'low-power' : 'high-performance',
        preserveDrawingBuffer: false,
      })
      if (!gl || gl.isContextLost()) throw new Error('WebGL 2 unavailable')
      gpu = new CardGPU(canvas, gl, lowPower)
      restoreStyle()
      report('webgl')
    } catch {
      report('fallback', 'WebGL 2 不可用，已切换到静态卡面 / Static preview only')
    }
  }

  function stop() {
    if (frame) cancelAnimationFrame(frame)
    frame = last = 0
  }

  function schedule() {
    if (disposed || !art || document.hidden || frame) return
    frame = requestAnimationFrame(tick)
  }

  function setView(patch: Partial<CardView>) {
    if (disposed) return
    let next = changeView(view, patch)
    if (patch.expanded && !view.expanded && status === 'webgl') {
      folded = view
      next = expandedView()
    } else if (view.expanded && patch.expanded === false) {
      next = Object.keys(patch).length === 1 && folded ? folded : next
      folded = undefined
    } else if (view.expanded && !next.auto) {
      next = expandedView(next)
    }
    if (status !== 'webgl') next.auto = false
    if (
      next.yaw === view.yaw &&
      next.pitch === view.pitch &&
      next.zoom === view.zoom &&
      next.auto === view.auto &&
      !!next.expanded === !!view.expanded
    )
      return
    if (!!next.expanded !== !!view.expanded) {
      tween = motion.matches ? undefined : { from: pose, start: performance.now(), spread }
      if (!next.expanded) folded = undefined
    }
    view = next
    options.onViewChange?.({ ...view })
    schedule()
  }

  function staticPreview() {
    if (!art) return
    const target = gl ? surface(width, height) : canvas
    if (target.width !== width) target.width = width
    if (target.height !== height) target.height = height
    composite(target, art, localView(view).z < 0, view.zoom, false)
    if (gl) {
      // A canvas that has owned a WebGL context cannot acquire a 2D context.
      canvas.style.backgroundImage = `url("${target.toDataURL('image/png')}")`
      canvas.style.backgroundSize = '100% 100%'
      canvas.style.backgroundRepeat = 'no-repeat'
      target.width = target.height = 1
    }
  }

  function degrade(lost: boolean) {
    stop()
    if (view.auto || view.expanded) setView({ ...initialView(), expanded: false })
    tween = undefined
    spread = 0
    if (!lost) {
      gpu?.dispose()
      gpu = undefined
      if (gl && !gl.isContextLost()) {
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
    }
    report(
      lost ? 'lost' : 'fallback',
      lost
        ? '图形上下文已丢失，暂时显示静态卡面 / Graphics context lost'
        : '3D 渲染不可用，已切换到静态卡面 / Static preview only',
    )
    staticPreview()
  }

  function draw() {
    if (disposed || !art) return
    if (gpu && status === 'webgl') {
      try {
        pose = view
        spread = view.expanded ? 1 : 0
        if (tween) {
          const t = motion.matches ? 1 : clamp((performance.now() - tween.start) / 580, 0, 1)
          const f = t * t * (3 - 2 * t)
          const { from } = tween
          const yawDelta = ((view.yaw - from.yaw + 540) % 360) - 180
          pose = {
            ...view,
            yaw: from.yaw + yawDelta * f,
            pitch: from.pitch + (view.pitch - from.pitch) * f,
            zoom: from.zoom + (view.zoom - from.zoom) * f,
          }
          spread = tween.spread + (spread - tween.spread) * f
          if (t === 1) tween = undefined
        }
        gpu.draw(art, pose, motion.matches ? 0 : elapsed, width, height, false, spread)
      } catch {
        degrade(!!gl?.isContextLost())
      }
    } else staticPreview()
    draws++
  }

  function tick(now: number) {
    frame = 0
    if (disposed || !art || document.hidden) return
    const delta = last ? now - last : 0
    last = now
    if (delta > 0) {
      samples.push(delta)
      if (samples.length > 3600) samples.shift()
    }
    if (!tween && view.auto && status === 'webgl') {
      const dt = Math.min(0.1, delta / 1000)
      elapsed += dt
      view = changeView(view, { yaw: view.yaw + dt * 22, auto: true })
      options.onViewChange?.({ ...view })
    }
    draw()
    if ((tween || view.auto) && status === 'webgl') schedule()
    else if (!pointers.size) last = 0
  }

  function resize(w: number, h: number, ratio = window.devicePixelRatio || 1) {
    if (disposed || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return
    const max = Math.min(gpu?.maxSide ?? 4096, lowPower ? 2048 : 4096)
    dpr = Math.min(
      Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
      lowPower ? 1 : 2,
      max / Math.max(w, h),
      Math.sqrt((lowPower ? 2500000 : 8294400) / (w * h)),
    )
    width = Math.max(1, Math.round(w * dpr))
    height = Math.max(1, Math.round(h * dpr))
    schedule()
  }

  initialize()
  resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height)

  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault()
      if (!disposed && status !== 'lost') degrade(true)
    },
    { signal },
  )
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      if (disposed) return
      gpu?.dispose()
      gpu = undefined
      initialize()
      schedule()
    },
    { signal },
  )
  document.addEventListener(
    'visibilitychange',
    () => {
      stop()
      if (!document.hidden) schedule()
    },
    { signal },
  )
  motion.addEventListener(
    'change',
    () => {
      if (motion.matches) setView({ auto: false })
      schedule()
    },
    { signal },
  )

  function distance() {
    const [a, b] = [...pointers.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || pointers.size >= 2) return
      if (!pointers.size) {
        samples.length = 0
        last = 0
      }
      setView({ auto: false })
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      canvas.focus({ preventScroll: true })
      try {
        canvas.setPointerCapture(event.pointerId)
      } catch {
        /* Synthetic pointer. */
      }
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (event) => {
      const point = pointers.get(event.pointerId)
      if (!point) return
      const before = distance()
      const dx = event.clientX - point.x,
        dy = event.clientY - point.y
      point.x = event.clientX
      point.y = event.clientY
      if (pointers.size === 2) {
        const after = distance()
        if (before > 2 && after > 2) setView({ zoom: (view.zoom * after) / before })
      } else if (status === 'webgl') {
        const scale = 180 / Math.max(220, Math.min(canvas.clientWidth, canvas.clientHeight))
        setView({ yaw: view.yaw + dx * scale, pitch: view.pitch + dy * scale * 0.7 })
      }
    },
    { signal },
  )
  function release(event: PointerEvent) {
    pointers.delete(event.pointerId)
    if (!pointers.size && !view.auto) last = 0
  }
  canvas.addEventListener('pointerup', release, { signal })
  canvas.addEventListener('pointercancel', release, { signal })
  canvas.addEventListener('lostpointercapture', release, { signal })
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1
      setView({ zoom: view.zoom * Math.exp(-event.deltaY * factor * 0.0012) })
    },
    { signal, passive: false },
  )
  canvas.addEventListener(
    'keydown',
    (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const next = viewKey(view, event.key)
      if (!next) return
      event.preventDefault()
      event.stopPropagation()
      setView(['f', 'home', 'r'].includes(event.key.toLowerCase()) ? { ...next, expanded: false } : next)
    },
    { signal },
  )

  return {
    async setProject(project, assets) {
      if (disposed) throw new Error('Card renderer disposed')
      const id = ++generation
      const active = () => !disposed && id === generation
      const limit = Math.min(gpu?.maxTexture ?? 4096, lowPower ? 1536 : 3072)
      const next = await prepareArtwork(structuredClone(project), { ...assets }, limit, art, active)
      if (!active()) throw new DOMException('Card load superseded', 'AbortError')
      art = next
      if (!document.hidden) draw()
      if (view.auto) schedule()
    },
    setView,
    resize,
    async renderPng(side = 'front', scale = 1) {
      if (disposed || !art) throw new Error('No card loaded')
      const snapshot = art
      const { width: w, height: h } = exportSize(snapshot.project, scale, gpu?.maxSide ?? 8192)
      const exportArt = await prepareArtwork(
        snapshot.project,
        snapshot.assets,
        Math.max(w, h),
        snapshot,
        () => !disposed,
      )
      if (disposed) throw new Error('Card renderer disposed')
      const fixed = { ...initialView(), yaw: side === 'back' ? 180 : 0 }
      if (gpu && status === 'webgl') {
        try {
          gpu.draw(exportArt, fixed, 0, w, h, true)
          if (gl?.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) {
            throw new Error('GPU rejected PNG dimensions')
          }
          // toBlob snapshots the buffer synchronously before asynchronous encoding.
          return png(canvas)
        } finally {
          draw()
        }
      }
      const target = surface(w, h)
      composite(target, exportArt, side === 'back', 1, true)
      return png(target)
    },
    stats() {
      const sorted = [...samples].sort((a, b) => a - b)
      const percentile = (q: number) => sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)] || 0
      const median = percentile(0.5)
      const info = gpu?.renderer.info
      return {
        backend: disposed ? 'disposed' : status,
        gpu: gpu?.device ?? 'Canvas 2D',
        width,
        height,
        dpr,
        lowPower: Number(lowPower),
        frames: draws,
        samples: sorted.length,
        medianFps: median ? 1000 / median : 0,
        p95Ms: percentile(0.95),
        textures: info?.memory.textures ?? 0,
        geometries: info?.memory.geometries ?? 0,
        programs: info?.programs?.length ?? 0,
        drawCalls: info?.render.calls ?? 0,
        maxTextureSize: gpu?.maxTexture ?? 0,
        maxExportSide: gpu?.maxSide ?? 8192,
        pendingFrame: Number(!!frame),
        pointers: pointers.size,
        yaw: view.yaw,
        pitch: view.pitch,
        zoom: view.zoom,
        auto: Number(view.auto),
        spread,
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      generation++
      stop()
      events.abort()
      for (const id of pointers.keys()) {
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
      }
      pointers.clear()
      gpu?.dispose()
      gpu = undefined
      art = undefined
      samples.length = 0
      restoreStyle()
      canvas.style.touchAction = original.touch
      if (original.tab === null) canvas.removeAttribute('tabindex')
      else canvas.setAttribute('tabindex', original.tab)
    },
  }
}
