<p align="center"><img src="desktop/brand/app-icon.png" width="76" alt="Live 2D Nano"></p>
<h1 align="center">Live 2D Nano</h1>
<p align="center">Turn layered artwork into a 2D avatar that follows your gaze, blinks and speaks.<br><br>
<a href="https://github.com/git-hubaobao/Live-2D-Nano/releases/download/v1.1.0/Live-2D-Nano-Setup-1.1.0-x64.exe"><b>Download for Windows x64 · v1.1.0</b></a> · <a href="https://github.com/git-hubaobao/Live-2D-Nano/releases/latest">Latest release</a> · <a href="README.md">简体中文</a></p>

<p align="center"><img src="docs/images/hubaobao.gif" width="804" alt="Hu Baobao showing expressions captured in Demo mode"></p>

## Try it without an API key

Install the Windows app and switch to **EN** in the toolbar. Hu Baobao, the built-in 37-layer demo, follows your cursor. Try the expressions and motions in Demo mode, or enable the camera and calibrate with a neutral expression. The Windows installer is unsigned. Compare its SHA-256 hash with `SHA256SUMS.txt` on the release page before running it.

![Workbench and live tracking parameters](docs/images/workbench.png)

- **Track locally.** MediaPipe runs on your device. Use the microphone for lip sync, adjust smoothing and gain, or control individual parameters by hand.
- **Open a desktop pet.** Launch the transparent, always-on-top avatar from Overlay. Keep the workbench open for live sync. Press `Ctrl+Shift+L` to toggle click-through.
- **Bring your own layers.** Import a layered PSD or a runtime ZIP without a key. Tune visibility, opacity, layer order and physics. Export PSD for painting or ZIP to preserve the rig. The WebGL2 renderer does not produce Cubism `.moc3` files.

![Dark workspace and separate hood, drawstring and hair layers](docs/images/layers.png)

## Optional AI tools

| Generate a portrait | Split artwork into layers |
| :---: | :---: |
| ![Portrait prompt and reference](docs/images/generate.png) | ![Layer extraction preview](docs/images/decompose.png) |
| Add a reference and choose 1K, 2K or 8K if supported. | Start with a PNG, JPEG or WebP. Choose fast or detailed extraction at 1K or 2K. |

Use [API settings](docs/images/settings.png) in the desktop app to configure Google or a compatible third-party provider. Third-party image generation requires a compatible Gemini `generateContent` endpoint and a supported Banana 3 image model. A chat endpoint alone is insufficient. The desktop app uses OS-backed encryption for saved keys. AI operations send the relevant prompts and images to your provider and may incur charges. Camera tracking does not use the image API.

## Build from source

Use Node.js 24 LTS and npm. Run the desktop app for provider selection, proxy settings and the native transparent window.

```sh
git clone https://github.com/git-hubaobao/Live-2D-Nano.git
cd Live-2D-Nano
npm ci
npm run desktop:standalone
```

| Command | Result |
| --- | --- |
| `npm run dev` | Vite and local API at development time; open `http://localhost:5173` |
| `npm run typecheck` | TypeScript checks |
| `npm run test:api:mock` | Mock provider, network and desktop API tests |
| `npm run build:desktop:win` | Windows application folder in `release/` |
| `npm run build:installer:win` | Windows x64 installer in `artifacts/` |

Based on [Return7-T/nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio). Code: [MIT](LICENSE). See [NOTICE](NOTICE.md) for demo artwork and third-party components.
