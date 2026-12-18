# 栖光（Qiguang）

想先听一段音乐，点首页的「直接放松」。想记录今天，就选一张照片，写下心情或随笔，再选「照片成曲」或「光影漫游」。同一张照片可以在日历唱架里补做另一种作品。

## 从试听到收藏

- **直接放松**　内置《街角的风》是预渲染的 30 秒 MP3，点开即听。服务端支持 HTTP Range 分段读取，有效范围请求返回 206。
- **照片成曲**　首次手势示范带你划过柔焦的城市高光散景。光丝跟随指尖，五线谱和音符逐渐淡出。照片光色和笔触共同决定 30 秒室内乐的段落与声部，可导出音频或视频。
- **光影漫游**　等待云端重绘时，跟着呼吸光斑和正念提示放松。八种画风包括水彩记忆空间、静光厚涂、双色叠印、柔雾色粉、几何叙事、电影光雾、岩彩微光和极简木刻。配置本地 Depth Anything V2 Small 后，可体验 3 倍连续真景深视差与遮挡补洞。画面每 7.2 秒完成一次横向满幅（±1.0）自动漫游，按住聚光、拖动探索，松手后平滑续接。点「翻看原照」对比重绘前后。
- **多模态实时 AI 配文**　在设置中随时开关「AI 实时配文」。开启后，服务结合照片、心情、随笔和本次作品特征（如旋律走向或画风），一次生成 3 则温暖正向的两行短笺。「换一句」在本地切换，随作品保存选择。断网、未配密钥或返回内容未通过校验时，自动使用本地规则配文。
- **日历唱架时间线**　按日期回看、筛选、重听或补做。作品保存在当前浏览器的 IndexedDB 中。换设备、换访问地址或清除网站数据都可能看不到原有记录，请提前导出想保留的音视频。

## 本地启动

安装 Node.js 20 或更高版本和 npm，在项目根目录运行以下命令，无需构建前端。

```sh
npm ci
npm start
```

`npm start` 直接运行 `node server.mjs`，默认监听 `0.0.0.0:4188`。本机打开 <http://127.0.0.1:4188/>，同一可信局域网内的手机可用电脑的局域网 IP 替换地址中的主机部分。仅本机使用时可执行 `HOST=127.0.0.1 npm start`。

依赖安装完成后，保持本地服务运行，无需外网或密钥即可试听、照片成曲、使用规则配文、导出音视频和查看本地唱架。云端重绘和实时 AI 配文需要网络与相应网关，真景深另需本地模型。

## 可选配置

### 用一个硅基流动密钥开启两项云端功能

在根目录新建 `.env.local`，也可以复制 `.env.example` 后编辑。已有配置时直接编辑原文件。只需在下面一行的等号后填入密钥，保存并重启服务。

```dotenv
SILICONFLOW_API_KEY=
```

| 功能 | 默认模型 | 覆盖变量 |
| --- | --- | --- |
| 光影漫游重绘 | `Qwen/Qwen-Image-Edit-2509` | `SILICONFLOW_MODEL` |
| 多模态实时配文 | `Qwen/Qwen3-VL-32B-Instruct` | `SILICONFLOW_CAPTION_MODEL` |

云端重绘会把照片发给图像服务。开启实时配文后，压缩后的原照、心情、随笔与作品特征也会经后端发送到配文服务。请只使用愿意分享的内容，密钥只放在服务端环境变量或本机 `.env.local` 中。局域网内其他能访问服务的人也能使用这些接口。

### 改用 OpenAI 兼容网关

- 重绘优先使用硅基流动。改用自定义网关时留空硅基流动密钥，填写 `IMAGE_API_BASE` 和 `IMAGE_API_KEY`，接口需支持 `/v1/images/edits`。`IMAGE_MODEL` 默认是 `gpt-image-2.5`。
- 配文优先使用成对配置的 `CAPTION_API_BASE` 和 `CAPTION_API_KEY`，其次使用硅基流动，最后复用图像网关。网关需支持带图片的 `/v1/chat/completions`。自定义网关的 `CAPTION_MODEL` 默认是 `gpt-6.2-sol`，请按供应商实际支持的模型调整。使用硅基流动时，模型依次取 `SILICONFLOW_CAPTION_MODEL`、`CAPTION_MODEL`、表中默认值。
- 旧配置 `GATEWAY_BASE_URL` 和 `GATEWAY_API_KEY` 仍可用。进程环境变量优先于 `.env.local`，后者优先于 `.env`。

### 启用本地真景深

建议使用 Python 3.11 创建虚拟环境。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

将 Depth Anything V2 Small 的 ONNX 权重放在 `.models/depth-anything-v2-small/model.onnx`，然后重启服务。也可通过 `DEPTH_MODEL_PATH` 和 `QIGUANG_PYTHON` 指定模型与解释器。模型和虚拟环境均不随仓库发布。

## 代码导航

| 位置 | 用途 |
| --- | --- |
| `server.mjs` | HTTP 静态服务、云端代理、景深进程调度、视频封装 |
| `styles.mjs`、`public/style-choice.js` | 重绘提示词与画风匹配 |
| `caption-prompt.mjs`、`public/caption-check.js`、`public/captions.js` | 实时配文提示词、结果校验、本地规则 |
| `depth-worker.py`、`requirements.txt` | ONNX 景深推理、遮挡修复与 Python 依赖 |
| `package.json`、`package-lock.json`、`.env.example` | 启动脚本、依赖锁定与配置模板 |
| `public/index.html`、`app.js`、`style.css`、`ui.js`、`icons.js` | 前端入口、页面交互与样式（以下文件均在 public 下） |
| `store.js`、`photo.js` | IndexedDB 存储与照片采样 |
| `silk.js`、`silk-shaders.js` | 指尖光丝与着色器 |
| `music.js`、`music-engine.js`、`audio.js` | 编曲和 Web Audio 合成 |
| `art.js`、`depth.js`、`three.module.js`、`three.core.min.js` | WebGL 景深渲染与 Three.js 运行时 |
| `street-wind-30s.mp3`、`street-wind-30s.json` | 预渲染试听音频与对应曲谱 |
| `street.jpg`、`demo-watercolor.jpg` | 内置封面与示例画页 |
