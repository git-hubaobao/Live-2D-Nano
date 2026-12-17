export type FrameStyle = 'chrome' | 'orbit' | 'stellar' | 'sunset'
type Ink = string | CanvasGradient
const accents: Record<FrameStyle, string> = {
  chrome: '#ff2532',
  orbit: '#58eaff',
  stellar: '#6eeaff',
  sunset: '#ff8645',
}

// A transparent print, with ornaments measured against the short side of the card.
export function drawFrame(ctx: CanvasRenderingContext2D, style: FrameStyle, accent?: string): void {
  const { width, height } = ctx.canvas
  const scale = Math.min(width, height) / 1024
  if (!scale) return
  const w = width / scale,
    h = height / scale,
    cx = w / 2,
    cy = h / 2
  const light = accent && /^#([a-f0-9]{3}|[a-f0-9]{6})$/i.test(accent) ? accent : accents[style]
  const tau = Math.PI * 2
  const gradient = (x: number, y: number, colors: string[]) => {
    const g = ctx.createLinearGradient(0, 0, x, y)
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c))
    return g
  }
  const paint = (path: string | Path2D, ink: Ink, weight = 0) => {
    const p = typeof path === 'string' ? new Path2D(path) : path
    if (weight) {
      ctx.strokeStyle = ink
      ctx.lineWidth = weight
      ctx.stroke(p)
    } else {
      ctx.fillStyle = ink
      ctx.fill(p)
    }
  }
  const circle = (x: number, y: number, r: number, ink: Ink, weight = 0) => {
    const p = new Path2D()
    p.arc(x, y, r, 0, tau)
    paint(p, ink, weight)
  }
  const glow = (d: string, weight: number) => {
    ctx.save()
    ctx.shadowBlur = 16 * scale
    ctx.shadowColor = light
    paint(d, light, weight)
    paint(d, '#ffffffb0', weight * 0.32)
    ctx.restore()
  }
  const reflect = (draw: (bottom: boolean) => void) => {
    for (const sx of [1, -1])
      for (const sy of [1, -1]) {
        ctx.save()
        ctx.translate(sx < 0 ? w : 0, sy < 0 ? h : 0)
        ctx.scale(sx, sy)
        draw(sy < 0)
        ctx.restore()
      }
  }
  const spark = (x: number, y: number, r: number, ink: Ink) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(r, r * 1.4)
    paint('M0 -1 Q.07 -.07 1 0 Q.07 .07 0 1 Q-.07 .07 -1 0 Q-.07 -.07 0 -1Z', ink)
    ctx.restore()
  }

  function chrome() {
    const black = '#090a12'
    const steel = gradient(155, 188, ['#586270', '#f7fbff', '#697485', '#283043', '#a5adba', '#30394d'])
    const gunmetal = gradient(0, cy, ['#4e5662', '#151928', '#363949', '#181a24', '#5d6270', '#252939'])
    const rim = gradient(0, cy, ['#ffffff', '#465266', '#c7d4e3', '#212534', '#d8e6f8'])
    reflect((bottom) => {
      // Twin rails, folded corner plates and a recessed triangular truss.
      if (bottom) {
        // The struts extend underneath the performers, around elbow height.
        ctx.save()
        ctx.scale(1.19, 1)
        const strut = `M39 ${cy - 73} l179 -165 h-53 l-126 116 M60 ${cy - 93} l38 -83 v48 l46 -92 v49 l39 -65`
        paint(strut, black, 9)
        paint(strut, steel, 4)
        glow(`M46 ${cy - 88} l159 -146`, 3)
        ctx.restore()
      }
      const edge = `M${cx + 1} 28 H64 L28 64 V${cy + 1}`
      paint(edge, black, 48)
      paint(edge, rim, 38)
      paint(edge, gunmetal, 34)
      paint(edge, black, 14)
      // Keep the number and rarity clear of the lower metalwork.
      ctx.save()
      if (bottom) ctx.scale(0.47, 0.47)
      const corner = 'M18 140 V57 L57 18 H222 L186 52 H126 L55 123 V193 L18 228Z'
      paint(corner, black, 13)
      paint(corner, steel)
      paint(corner, '#eef6ff', 2)
      const brace = 'M40 98 V45 H97Z'
      paint(brace, black)
      paint('M41 71 L71 45 M59 45 L41 61 M46 97 L97 46', steel, 5)
      paint('M65 167 V122 L125 62 H169 L146 83 H133 L84 132 V149Z', black, 6)
      paint('M65 167 V122 L125 62 H169 L146 83 H133 L84 132 V149Z', steel)
      for (const [x, y] of [
        [32, 164],
        [164, 32],
        [63, 102],
      ]) {
        circle(x, y, 8, black)
        circle(x, y, 6, steel)
        circle(x, y, 3, black)
      }
      ctx.restore()
      glow(`M28 ${bottom ? 120 : 240} V${cy - 179} M${bottom ? 120 : 239} 28 H${cx - 115}`, 8)
      for (let i = 0; i < 4; i++) {
        const y = cy - 172 + 19 * i
        paint(`M20 ${y + 14} l17 -10`, steel, 5)
      }
      const hub = `M1 ${cy - 123} l50 43 v32 l18 19 V${cy + 1}`
      paint(hub + ' H1Z', gunmetal)
      paint(hub, rim, 2)
      glow(`M28 ${cy - 72} V${cy + 1}`, 9)
      paint(`M83 ${cy + 1} v-39 l-18 -21`, light, 4)
      paint(`M${cx - 132} 8 l43 43 H${cx + 1} V1 H${cx - 132}Z`, gunmetal)
      paint(`M${cx - 132} 8 l43 43 H${cx + 1}`, rim, 5)
    })
    for (const y of [31, h - 31]) {
      ctx.save()
      ctx.translate(cx, y)
      if (y > cy) ctx.scale(0.62, 0.62)
      const titanium = gradient(32, 37, ['#d8e3eb', '#3f4450', '#adb8c6'])
      circle(0, 0, 41, black)
      circle(0, 0, 36, titanium, 6)
      for (let i = 0; i < 18; i++) {
        ctx.rotate(tau / 18)
        paint('M-4 -31 L2 -18 L6 -18 L2 -31Z', titanium)
      }
      circle(0, 0, 14, light, 4)
      circle(0, 0, 8, titanium)
      ctx.restore()
    }
  }

  function orbit() {
    const ink = '#3d566b'
    const alloy = gradient(70, 135, ['#fff', '#abc2cf', '#f9fafc', '#829baa', '#f2ffff'])
    const silver = gradient(0, cy, ['#a2b5c5', '#f8ffff', '#c0d7e2', '#7994a5', '#e9feff'])
    reflect((bottom) => {
      const rail = `M${cx + 1} 20 H84 Q20 20 20 84 V${cy + 1}`
      paint(rail, '#233f59ab', 42)
      paint(rail, silver, 37)
      paint(rail, ink, 9)
      glow(rail, 5)
      // Quarter-circle gauge recessed beneath the polished shell.
      ctx.save()
      if (bottom) ctx.scale(0.36, 0.36)
      const arc = 'M47 245 A198 198 0 0 1 245 47'
      paint(arc, ink, 34)
      paint(arc, alloy, 31)
      paint(arc, '#274257', 19)
      ctx.save()
      ctx.translate(245, 245)
      for (let i = 0; i <= 46; i++) {
        paint(i % 5 ? 'M-203 0 H-193' : 'M-206 0 H-190', i % 5 ? '#e1f7ff' : light, i % 5 ? 2 : 5)
        ctx.rotate(tau / 184)
      }
      ctx.restore()
      glow('M70 245 A175 175 0 0 1 245 70', 5)
      const shell = 'M7 246 V58 Q7 7 58 7 H263 L225 44 Q70 56 44 225 L7 265Z'
      paint(shell, ink, 4)
      paint(shell, alloy)
      paint('M21 193 V63 Q21 21 63 21 H193 L155 42 Q69 69 42 155Z', '#edf4f9')
      paint('M21 193 V63 Q21 21 63 21 H193 L155 42 Q69 69 42 155Z', '#62788e', 2)
      circle(63, 63, 22, ink)
      circle(63, 63, 18, alloy)
      circle(63, 63, 12, ink)
      circle(63, 63, 8, light)
      ctx.restore()
      const seam = `M6 ${cy - 146} l43 51 V${cy + 1}`
      paint(seam, ink, 4)
      paint(seam + ' H6Z', silver)
      paint(`M30 ${cy - 87} V${cy + 1}`, ink, 14)
      glow(`M30 ${cy - 83} V${cy + 1}`, 7)
      const bar = `M${cx - 180} 5 l37 39 H${cx + 1}`
      paint(bar, ink, 3)
      paint(bar + ' V5Z', silver)
      paint(`M${cx - 138} 18 l10 13 H${cx + 1} V18Z`, ink)
      glow(`M${cx - 120} 25 H${cx + 1}`, 5)
    })
  }

  function celestial(sun: boolean) {
    const dusk = sun ? '#571b41' : '#112654'
    const shine = sun ? '#ffce81' : '#acddff'
    const jewel = gradient(0, cy, [shine, '#fffbd5', light, '#fffdf8', shine])
    const border = new Path2D()
    border.roundRect(28, 28, w - 56, h - 56, 50)
    paint(border, dusk + '9c', 18)
    paint(border, jewel, 8)
    reflect((bottom) => {
      if (bottom) {
        paint(`M${cx + 1} 48 H68 Q48 48 48 68 V${cy + 1}`, jewel, 2)
        spark(40, 40, 20, '#fff5c6')
      } else {
        const bough = 'M48 267 Q50 48 267 48 Q102 67 48 267Z'
        paint(bough, dusk, 6)
        paint(bough, jewel)
        paint(`M${cx + 1} 48 H234 A186 186 0 0 0 48 234 V${cy + 1}`, jewel, 2)
      }
      if (sun) {
        if (!bottom) {
          paint('M57 165 Q100 96 165 57 Q99 74 57 165Z', jewel)
          paint('M56 125 Q60 62 125 56 Q82 70 56 125Z', jewel)
        }
        for (let i = 0; i < 4; i++) {
          paint(`M28 ${cy - 25 - i * 19} q${135 - i * 17} 0 0 -59`, jewel, 4)
        }
      } else {
        if (!bottom) {
          spark(84, 84, 31, '#fff5c6')
          const line = 'M35 360 L76 305 L41 233 L111 214 L150 153 L237 125 L278 47'
          paint(line, dusk, 4)
          paint(line, jewel, 2)
          for (const [x, y, r] of [
            [76, 305, 10],
            [111, 214, 7],
            [150, 153, 20],
            [237, 125, 6],
          ]) {
            circle(x, y, r + 4, dusk + '7a')
            spark(x, y, r, '#fffedd')
            circle(x, y, r * 0.25, light)
          }
        }
        paint(`M28 ${cy - 169} q0 105 55 169 H28Z`, jewel)
      }
    })
    for (const x of [43, w - 43]) {
      circle(x, cy, 27, dusk)
      circle(x, cy, 26, jewel, 4)
      spark(x, cy, 20, light)
    }
    ctx.save()
    ctx.translate(cx, 29)
    for (let i = -12; i <= 12; i++) {
      ctx.save()
      ctx.rotate((i * Math.PI) / 26)
      const len = sun ? (i % 2 ? 85 : 125) : i % 2 ? 68 : 79
      paint(`M-3 56 L0 ${len} L3 56Z`, jewel)
      if (i % 2 === 0) circle(0, len + 8, 3, '#fff9da')
      ctx.restore()
    }
    circle(0, 0, 51, dusk)
    circle(0, 0, 50, jewel, 5)
    if (sun) {
      circle(0, 0, 40, light)
      for (let i = 1; i <= 4; i++) {
        const half = Math.sqrt(40 ** 2 - (i * 9) ** 2)
        paint(`M-${half} ${i * 9} H${half}`, '#fff8cc', 4)
      }
    } else {
      paint('M-27 -22 A36 36 0 0 0 31 18 Q-12 37 -27 -22Z', '#fff4c1')
      spark(9, 0, 19, light)
    }
    ctx.restore()
    spark(cx, h - 29, 20, '#fffdd0')
  }

  ctx.save()
  try {
    ctx.scale(scale, scale)
    ctx.lineJoin = 'round'
    if (style === 'chrome') chrome()
    else if (style === 'orbit') orbit()
    else celestial(style === 'sunset')
  } finally {
    ctx.restore()
  }
}
