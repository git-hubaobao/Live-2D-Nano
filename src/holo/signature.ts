import { orderedLayers, type CardDocument, type CardLayer } from './contracts'

// Original pen drawings. The open paths trace the fine strokes and the closed
// paths add pressure to downstrokes, loops and tapered flourishes.
const marks = {
  HuBaoBao: {
    width: 503, height: 148,
    line: `
      M14 84 C-2 63 71 -8 71 24 C69 42 37 96 25 118
      M120 13 C99 44 58 115 76 106 Q90 97 110 71
      M21 85 C37 66 114 61 154 32
      M115 61 C87 115 111 118 142 59 C118 111 134 103 158 78
      M155 111 Q184 58 196 29
      M157 61 C134 62 201 3 225 17 C248 32 186 62 177 61 C253 43 197 113 161 106
      M257 65 C251 42 206 95 226 97 Q238 99 262 57 Q237 113 276 73
      M297 56 C280 48 253 100 279 94 C294 90 308 55 291 61 C280 66 303 85 337 43
      M307 103 Q328 69 350 24
      M317 50 C294 56 350 2 377 17 C401 32 339 58 334 57 C403 42 361 105 319 96
      M409 59 C402 35 358 90 377 90 Q388 91 414 50 Q390 109 427 69
      M446 52 C429 45 405 94 428 89 C448 85 463 48 442 57 Q436 75 469 58
      M432 117 C491 82 504 103 433 125 Q424 116 409 111`,
    ink: `
      M69 19 Q84 23 26 120 Q16 119 64 35Z M121 9 Q71 92 78 105 Q56 124 92 51Z
      M110 67 Q119 57 118 61 Q96 109 108 99 Q89 107 110 67
      M199 23 Q185 69 151 116 Q156 89 199 23 M220 16 Q252 29 185 60 Q235 32 220 16
      M203 57 Q244 69 177 106 Q220 76 203 57
      M251 56 Q224 79 226 98 Q206 92 239 62Z
      M354 20 Q343 55 302 108 Q315 72 354 20
      M369 16 Q401 28 344 57 Q380 31 369 16 M359 53 Q396 62 334 97 Q374 72 359 53
      M402 49 Q377 75 377 91 Q359 86 394 53Z
      M68 137 Q147 103 426 108 Q191 116 68 137
      M467 12 Q466 31 482 33 Q466 36 457 54 Q460 36 444 34 Q459 31 467 12`,
  },
  aespa: {
    width: 424, height: 152,
    line: `
      M118 53 C90 17 13 144 78 103 Q99 88 127 40 Q63 149 161 68
      C198 32 153 38 132 78 C110 129 182 83 234 33
      C241 16 220 33 207 51 C184 82 237 78 183 99 C159 106 238 53 262 40
      Q229 91 202 137 Q258 43 290 49 C308 55 267 105 247 92 Q291 81 332 46
      C319 37 277 100 306 90 Q329 80 352 36 C302 114 343 90 414 36
      M19 85 C-43 106 165 -11 257 15 Q273 20 229 42`,
    ink: `
      M116 47 C91 48 45 115 71 107 C37 119 72 47 116 47
      M132 33 Q98 95 103 102 Q78 113 132 33
      M158 48 Q125 92 140 97 Q112 95 158 48
      M245 21 C165 80 252 68 193 96 C234 70 159 79 245 21
      M267 32 Q218 130 194 146 Q203 116 267 32
      M287 49 Q298 55 259 91 Q312 59 287 49
      M335 42 Q312 54 301 89 Q289 85 307 61Z
      M358 26 Q334 75 334 83 Q314 94 358 26
      M45 136 C114 103 319 103 396 88 C345 100 140 111 45 136
      M375 10 Q367 28 386 30 Q365 32 358 56 Q364 32 344 31 Q365 29 375 10`,
  },
  ae4pa: {
    width: 430, height: 164,
    line: `
      M13 111 Q82 40 99 61 C83 39 16 154 79 99 L115 55 Q50 151 150 77
      C194 32 123 57 121 101 Q121 134 235 11 L160 94 L295 55
      M245 28 L181 146
      M266 58 Q229 124 213 152 C252 85 297 35 303 54 Q304 72 252 98
      Q287 87 340 46 C315 41 284 112 317 86 L360 41 Q297 127 398 47
      M347 26 L417 17 L389 45`,
    ink: `
      M101 58 Q69 69 54 111 Q43 76 101 58
      M118 47 Q82 110 92 108 Q66 120 118 47
      M156 58 Q122 91 128 105 Q105 98 156 58
      M241 7 L174 85 L297 53 L148 102Z
      M252 17 Q219 100 173 154 Q189 113 252 17
      M272 47 Q262 89 207 159 Q219 121 272 47
      M298 50 Q305 61 264 93 Q318 63 298 50
      M340 44 Q310 67 307 91 Q293 83 320 54Z
      M365 34 Q334 85 344 82 Q322 99 365 34
      M25 144 Q238 90 374 96 L294 121 L337 102 Q190 114 25 144
      M367 21 L422 14 L391 41 L407 23Z`,
  },
  A2O: {
    width: 429, height: 159,
    line: `
      M18 138 C88 67 176 -12 158 28 Q126 88 109 136
      M34 100 Q91 70 203 62
      M188 54 C182 33 289 -6 267 34 Q254 58 157 117 Q217 87 347 112
      M365 31 C349 -7 242 115 299 114 C341 113 418 7 360 19 Q326 26 296 68
      M43 76 C-24 95 267 -18 404 57 C431 86 297 133 194 137`,
    ink: `
      M8 148 Q48 87 151 19 Q71 86 8 148
      M158 17 Q176 18 108 145 Q104 122 151 34Z
      M19 108 Q77 67 215 61 Q91 80 19 108
      M190 55 C169 31 291 -7 271 34 Q250 73 158 118 Q269 39 263 26 Q249 9 190 55
      M142 128 C192 81 291 95 380 120 C280 107 204 97 142 128
      M364 26 C338 25 269 114 301 114 C244 120 324 19 364 26
      M366 20 Q407 16 325 106 Q402 50 383 21 Q378 14 366 20
      M377 111 Q375 128 393 132 Q375 132 366 151 Q369 134 352 130 Q370 129 377 111`,
  },
  A3O: {
    width: 433, height: 166,
    line: `
      M18 128 C45 83 199 -24 151 32 Q116 84 99 137
      M25 94 Q113 73 180 65
      M175 45 C197 19 300 1 262 33 L186 75 C277 33 266 99 173 122 Q132 133 164 105
      M361 30 C314 8 218 149 311 108 C352 90 423 -6 339 21 Q298 35 284 68
      M22 60 C39 41 84 36 121 42
      M293 76 Q381 58 423 22`,
    ink: `
      M7 141 Q39 76 150 16 Q61 81 7 141
      M157 14 C190 1 103 143 97 146 Q101 111 157 14
      M18 97 Q101 73 189 62 Q114 83 18 97
      M171 52 C195 9 337 -14 236 49 L176 80 C315 6 240 19 171 52
      M183 74 C284 19 261 111 166 124 C224 104 284 42 183 74
      M355 26 C308 20 231 134 301 113 C262 113 322 31 355 26
      M364 17 C412 18 347 91 292 114 C355 77 384 30 364 17
      M289 79 Q341 60 402 37 Q360 65 289 79
      M56 154 C187 127 292 105 412 119 L332 144 L381 123 Q261 126 56 154`,
  },
}

function signedName(text: string) {
  switch (text.toLowerCase()) {
    case '胡爆爆':
    case 'hubaobao': return 'HuBaoBao'
    case 'aespa': return 'aespa'
    case 'ae4pa-demo':
    case 'ae4pa': return 'ae4pa'
    case 'a2o-lite-neon':
    case 'a2o': return 'A2O'
    case 'a3o-life-neon':
    case 'a3o': return 'A3O'
    default: return text
  }
}

function drawName(name: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const mark = Object.hasOwn(marks, name) ? marks[name as keyof typeof marks] : null
  canvas.width = 1440
  if (mark) {
    const scale = canvas.width / mark.width
    canvas.height = Math.ceil(mark.height * scale)
    ctx.scale(scale, scale)
    ctx.fillStyle = ctx.strokeStyle = '#fff'
    ctx.lineWidth = 4.6
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.stroke(new Path2D(mark.line))
    ctx.fill(new Path2D(mark.ink))
  } else {
    const font = '256px "Segoe Script", "Snell Roundhand", STXingkai, KaiTi, cursive'
    ctx.font = font
    const m = ctx.measureText(name)
    const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight
    const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
    const scale = Math.min(1350 / Math.max(1, width), 720 / Math.max(1, height))
    canvas.height = Math.ceil(height * scale) + 50
    ctx.font = font
    ctx.fillStyle = '#fff'
    ctx.translate((canvas.width - width * scale) / 2, 25)
    ctx.scale(scale, scale)
    ctx.fillText(name, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent)
  }
  return canvas
}

export async function addSignature(doc: CardDocument, text = doc.project.title): Promise<CardDocument> {
  const { project } = doc
  const name = signedName(text.trim() || 'PhotoCut')
  const canvas = drawName(name)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => b ? resolve(b) : reject(Error('签名生成失败 / Signature failed')), 'image/png'),
  )
  const previous = project.layers.find((l) => l.role === 'signature')
  const layers = project.layers.filter((l) => l !== previous)
  const assets = { ...doc.assets }
  const metadata = { ...project.assets }
  if (previous && !layers.some((l) => l.assetId === previous.assetId)) {
    delete assets[previous.assetId]
    delete metadata[previous.assetId]
  }
  const assetId = crypto.randomUUID()
  const wide = project.width > project.height
  const layer: CardLayer = {
    id: assetId,
    role: 'signature',
    visible: true,
    depth: 0,
    opacity: 1,
    fit: 'contain',
    x: wide ? 0.29 : 0.21,
    y: wide ? 0.26 : 0.32,
    scale: wide ? 0.24 : 0.38,
    rotation: -8,
    signatureColor: wide || name === 'HuBaoBao' ? 'black' : 'gold',
    ...previous,
    assetId,
    signatureText: name,
  }
  assets[assetId] = blob
  metadata[assetId] = {
    path: 'assets/' + assetId + '.png',
    mime: blob.type,
    width: canvas.width,
    height: canvas.height,
  }
  layers.push(layer)
  return {
    project: { ...project, assets: metadata, layers: orderedLayers({ ...project, layers }) },
    assets,
  }
}
