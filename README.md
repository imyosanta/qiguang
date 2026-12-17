# 栖光（Qiguang）

《栖光》是一款面向日常情绪放松的光影音频互动 Web 应用。你可以直接进入内置放松试听，也可以随手拍下或选取一张日常照片，在指尖光丝中生成一段专属小曲，并可选触发画风重绘与 2.5D 景深视差分层，最后将作品留存在自己的日历唱架时间线中随时回看。

## 核心功能

- **直接放松**：打开首页即可试听内置曲目《街角的风》，无需登录、无需上传照片，直接进入安静的听觉放松状态。
- **照片成曲**：读取照片光色与明暗分布，在 3:4 画面上随指尖触控生成光丝笔迹并实时合成舒缓音乐，支持导出音频/短视频。
- **景深重绘（可选增强）**：结合当前心境与画面光色自动匹配八种画风（水彩记忆空间、静光厚涂、双色叠印、柔雾色粉、几何叙事、电影光雾、岩彩微光、极简木刻），调用图像重绘接口并配合本地 Depth Anything V2 Small 模型生成双层连续景深视差，轻拖画布即可感受远近层次。
- **作品意义配文**：根据照片光色特征与当下心境，为每件作品生成契合氛围的短句配文，也支持自定义微调。
- **日历唱架时间线**：全部创作默认保存在浏览器本地（IndexedDB），以日历与唱片架时间线形式回看、重听、对比原照与重绘效果。

## 目录结构

```text
.
├── server.mjs           # Node.js 后端入口（静态资源服务、重绘代理、景深推理调度、视频封装）
├── styles.mjs           # 八种重绘画风规则与光色/心境匹配策略
├── depth-worker.py      # 本地景深推理与遮挡修复工作进程（Depth Anything V2 Small ONNX）
├── public/              # 前端静态资源（零构建原生 ES Modules）
│   ├── index.html       # 单页入口
│   ├── style.css        # 移动端优先视觉与动效样式
│   ├── app.js           # 页面流转与交互主控
│   ├── ui.js / icons.js # UI 组件与矢量图标
│   ├── store.js         # 浏览器本地 IndexedDB 作品存储
│   ├── photo.js         # 照片采样与光色特征提取
│   ├── silk.js / silk-shaders.js  # 光丝触控笔迹渲染
│   ├── music.js / music-engine.js / audio.js  # 照片成曲与 Web Audio 实时合成
│   ├── depth.js / art.js # WebGL (Three.js) 双层景深视差渲染
│   ├── captions.js      # 作品意义配文生成
│   ├── three.module.js / three.core.min.js  # 内置 Three.js 运行时
│   └── street.jpg / demo-watercolor.jpg     # 内置示例插画与封面
├── package.json         # Node.js 依赖与启动脚本
├── requirements.txt     # Python 景深推理可选依赖
├── .env.example         # 环境变量配置模板
└── .gitignore
```

## 技术栈

- **前端**：原生 HTML5 / CSS3 / ES Modules、Web Audio API、Canvas 2D、WebGL（Three.js）、IndexedDB
- **后端**：Node.js（原生 `node:http`）、`@napi-rs/canvas`、`@ffmpeg-installer/ffmpeg`
- **本地景深推理（可选）**：Python 3 + ONNX Runtime + OpenCV + Pillow + Depth Anything V2 Small（`model.onnx`）

## 本地运行步骤

### 1. 环境要求

- **必需**：Node.js `>= 20` 与 npm
- **可选（仅本地景深分层需要）**：Python `>= 3.9`

### 2. 安装依赖并启动

```bash
npm install
npm start
```

默认监听 `0.0.0.0:4188`，启动后在浏览器访问：

- 本机访问：`http://127.0.0.1:4188/`
- 局域网手机访问：`http://<你的局域网IP>:4188/`

可通过环境变量自定义端口或监听地址，例如：

```bash
PORT=4188 HOST=0.0.0.0 npm start
```

> **离线完整运行说明**：即使**不配置任何外部生图 API 网关**、也**不下载景深模型**，应用依然可以正常启动并离线完整运行——包括首页直接放松试听、上传照片成曲、光丝交互、作品意义配文、视频导出以及日历唱架时间线回看。仅在点击触发「景深重绘」时，才会分别依赖外部生图接口与本地景深模型。

### 3. 可选：启用本地景深分层（Depth Anything V2 Small）

如需在重绘后体验 2.5D 景深视差拖拽，请准备 Python 虚拟环境并放置 ONNX 模型文件：

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

将 Depth Anything V2 Small 的 `model.onnx` 放置到默认路径：

```text
.models/depth-anything-v2-small/model.onnx
```

或者在 `.env.local` 中通过 `DEPTH_MODEL_PATH` 指定模型路径（也可用 `QIGUANG_PYTHON` 指定 Python 解释器路径）。

### 4. 可选：配置外部图像重绘 API 网关

复制 `.env.example` 为 `.env.local`（`.env.local` 已被 `.gitignore` 忽略，不会提交到仓库）：

```bash
cp .env.example .env.local
```

在 `.env.local` 中填入兼容 OpenAI `/v1/images/edits` 协议的接口地址与密钥：

```dotenv
IMAGE_API_BASE=https://your-image-gateway.example.com/v1
IMAGE_API_KEY=your-api-key-here
IMAGE_MODEL=gpt-image-2.5
```

保存后重新执行 `npm start` 即可生效。
