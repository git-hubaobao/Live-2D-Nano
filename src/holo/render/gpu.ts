import {
  CanvasTexture,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  NoColorSpace,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three'
import type { CardView } from '../contracts'
import type { Artwork, Raster } from './art'
import {
  bevel,
  cameraFrame,
  corner,
  layerShift,
  localView,
  radians,
  stackFrame,
  stackGap,
  thickness,
  unit,
} from './layout'
import { edgeFragment, edgeVertex, faceFragment, faceVertex } from './shaders'

function rounded(aspect: number) {
  const x = aspect / 2,
    y = 0.5
  const r = Math.min(corner, x * 0.45)
  const shape = new Shape()
  shape.moveTo(-x + r, -y)
  shape.lineTo(x - r, -y)
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(x, y - r)
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2, false)
  shape.lineTo(-x + r, y)
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(-x, -y + r)
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false)
  shape.closePath()
  return shape
}

function printMaterial() {
  return new ShaderMaterial({
    vertexShader: faceVertex,
    fragmentShader: faceFragment,
    transparent: true,
    premultipliedAlpha: true,
    // Ink sits on the same plane as the base. Face visibility and renderOrder
    // already select and stack the prints, so avoid a coplanar depth test.
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uImage: { value: null },
      uRect: { value: new Vector4() },
      uRotation: { value: new Vector2(1, 0) },
      uShift: { value: new Vector2() },
      uTexel: { value: new Vector2() },
      uEye: { value: new Vector3() },
      uFinish: { value: new Vector4() },
      uOpacity: { value: 1 },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uSpread: { value: 0 },
      uKind: { value: 0 },
      uAlphaMask: { value: false },
    },
  })
}

// Text and metallic signatures both use the pre-colored ink pass.
const kinds = { background: 0, middle: 1, subject: 2, lineart: 3, text: 4, back: 5, frame: 6, signature: 4 }

export class CardGPU {
  readonly renderer: WebGLRenderer
  readonly maxSide: number
  readonly maxTexture: number
  readonly device: string
  private scene = new Scene()
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
  private root = new Group()
  private aspect = 0
  private face!: ShapeGeometry
  private body!: ExtrudeGeometry
  private edge = new ShaderMaterial({
    vertexShader: edgeVertex,
    fragmentShader: edgeFragment,
    uniforms: { uFoil: { value: 0 } },
  })
  private bases = [new MeshBasicMaterial({ color: 0x202b49 }), new MeshBasicMaterial({ color: 0x172237 })]
  private slots: Mesh<ShapeGeometry, ShaderMaterial>[] = []
  private textures = new Map<Raster, CanvasTexture>()
  private current?: Artwork
  private shaderFailed = false
  private anisotropy: number

  constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, lowPower: boolean) {
    this.renderer = new WebGLRenderer({ canvas, context: gl, alpha: true, antialias: !lowPower })
    this.renderer.setClearColor(new Color(0x000000), 0)
    this.renderer.debug.onShaderError = () => {
      this.shaderFailed = true
    }
    this.camera.position.z = 5
    this.scene.add(this.root)
    this.maxTexture = Math.min(8192, this.renderer.capabilities.maxTextureSize)
    const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array
    this.maxSide = Math.min(
      this.maxTexture,
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      viewport[0],
      viewport[1],
    )
    this.anisotropy = Math.min(lowPower ? 1 : 4, this.renderer.capabilities.getMaxAnisotropy())
    this.device = String(gl.getParameter(gl.RENDERER))
  }

  private geometry(aspect: number) {
    this.aspect = aspect
    this.face?.dispose()
    this.body?.dispose()
    this.root.clear()
    const shape = rounded(aspect)
    this.face = new ShapeGeometry(shape, 10)
    this.body = new ExtrudeGeometry(shape, {
      depth: thickness - 2 * bevel,
      steps: 1,
      curveSegments: 10,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 4,
    })
    this.body.translate(0, 0, -thickness / 2 + bevel)
    // ExtrudeGeometry separates its caps from the bevel and wall triangles.
    const wall = this.body.groups.find((group) => group.materialIndex === 1)
    if (!wall) throw new Error('Card edge geometry is unavailable')
    this.body.setDrawRange(wall.start, wall.count)
    this.root.add(new Mesh(this.body, this.edge))
    for (let i = 0; i < 2; i++) {
      const mesh = new Mesh(this.face, this.bases[i])
      mesh.position.z = ((i ? -1 : 1) * thickness) / 2
      mesh.rotation.y = i ? Math.PI : 0
      this.root.add(mesh)
    }
    for (const mesh of this.slots) {
      mesh.geometry = this.face
      this.root.add(mesh)
    }
  }

  private bind(art: Artwork) {
    const aspect = art.project.width / art.project.height
    if (this.aspect !== aspect) this.geometry(aspect)
    const used = new Set(art.prints.map((print) => print.raster))
    for (const [raster, texture] of this.textures) {
      if (!used.has(raster)) {
        texture.dispose()
        this.textures.delete(raster)
      }
    }
    for (const raster of used) {
      if (this.textures.has(raster)) continue
      const texture = new CanvasTexture(raster.canvas)
      texture.colorSpace = NoColorSpace
      texture.flipY = false
      texture.premultiplyAlpha = true
      texture.anisotropy = this.anisotropy
      texture.needsUpdate = true
      this.textures.set(raster, texture)
    }
    while (this.slots.length > art.prints.length) {
      const mesh = this.slots.pop()!
      this.root.remove(mesh)
      mesh.material.dispose()
    }
    const fx = art.project.effects
    this.edge.uniforms.uFoil.value = unit(fx.foil)
    art.prints.forEach(({ layer, raster, rect }, index) => {
      let mesh = this.slots[index]
      if (!mesh) {
        mesh = new Mesh(this.face, printMaterial())
        this.slots.push(mesh)
        this.root.add(mesh)
      }
      const back = layer.role === 'back'
      mesh.position.z = ((back ? -1 : 1) * thickness) / 2
      // The rear is a second outward-facing plane with its own upright UVs.
      mesh.rotation.y = back ? Math.PI : 0
      mesh.renderOrder = index + 1
      const u = mesh.material.uniforms
      u.uImage.value = this.textures.get(raster)
      u.uRect.value.set(rect.x, rect.y, rect.width, rect.height)
      const angle = layer.role === 'signature' ? radians(layer.rotation ?? 0) : 0
      u.uRotation.value.set(Math.cos(angle), Math.sin(angle))
      u.uTexel.value.set(1 / raster.canvas.width, 1 / raster.canvas.height)
      u.uFinish.value.set(unit(fx.foil), unit(fx.sparkle), unit(fx.outline), unit(fx.bloom))
      u.uOpacity.value = unit(layer.opacity)
      u.uKind.value = kinds[layer.role]
      u.uAlphaMask.value = raster.transparent
      u.uAspect.value = aspect
    })
    this.current = art
  }

  draw(
    art: Artwork,
    view: CardView,
    time: number,
    width: number,
    height: number,
    exporting: boolean,
    spread = 0,
  ) {
    if (this.current !== art) this.bind(art)
    const canvas = this.renderer.domElement
    if (canvas.width !== width || canvas.height !== height) this.renderer.setSize(width, height, false)
    const count = spread ? art.prints.filter((p) => p.layer.role !== 'back').length : 0
    const gap = spread * stackGap(this.aspect)
    const depth = Math.max(0, count - 1) * gap
    const frame = spread
      ? stackFrame(this.aspect, width / height, depth, view)
      : cameraFrame(this.aspect, width / height, view.zoom, exporting)
    this.camera.left = -frame.width / 2
    this.camera.right = frame.width / 2
    this.camera.top = frame.height / 2
    this.camera.bottom = -frame.height / 2
    this.camera.updateProjectionMatrix()
    this.root.rotation.set(radians(view.pitch), radians(view.yaw), 0, 'XYZ')
    this.root.position.set(0, 0, -depth / 2).applyQuaternion(this.root.quaternion)
    const eye = localView(view)
    let plane = 0
    this.slots.forEach((mesh, index) => {
      const print = art.prints[index]
      const back = print.layer.role === 'back'
      mesh.position.z = back ? -thickness / 2 : thickness / 2 + plane++ * gap
      mesh.visible = back ? eye.z < -0.00001 : eye.z > 0.00001
      if (!mesh.visible) return
      const u = mesh.material.uniforms
      const shift = layerShift(print.rect, view)
      u.uSpread.value = back || plane === 1 ? 0 : spread
      u.uShift.value.set(shift.x * (1 - spread), shift.y * (1 - spread))
      u.uEye.value.set(back ? -eye.x : eye.x, eye.y, Math.abs(eye.z))
      u.uTime.value = time
    })
    this.renderer.render(this.scene, this.camera)
    if (this.shaderFailed) throw new Error('Card shader compilation failed')
    if (this.renderer.getContext().isContextLost()) throw new Error('WebGL context lost')
  }

  dispose() {
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
    for (const mesh of this.slots) mesh.material.dispose()
    this.slots.length = 0
    this.face?.dispose()
    this.body?.dispose()
    this.edge.dispose()
    this.bases.forEach((material) => material.dispose())
    this.root.clear()
    this.scene.clear()
    this.current = undefined
    this.renderer.dispose()
  }
}
