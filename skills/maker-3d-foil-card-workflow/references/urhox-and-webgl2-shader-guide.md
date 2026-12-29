# UrhoX BLGL 与 WebGL2 着色器避坑指南

## 1. UrhoX 原生 Runtime（BLGL + Metal / GLSL）

### 场景层级

- `Print` 卡片根节点（X 轴微仰 `leanDeg = 8°`）：
  - `BrassEdge`（`Models/Box.mdl`，缩放 `2.0 × 3.0 × 0.0232`，材质 `Foil/edge.xml`）
  - 5 个正面平面（`Models/Plane.mdl`，`CULL_CCW`，`viewMask = 1`，严格按 Z 由远到近排布）：`sky`, `figure`, `blade`, `frame`, `chips`
  - 1 个背面平面（`Models/Plane.mdl`，绕 Y 旋转 180°，`Foil/back.xml`）
- `StudioSky`（`Skybox`，`viewMask = 2`，避免污染地板反射 Alpha）
- `StudioFloor`（`Models/Plane.mdl` 位于 `y = -1.55`，采样 `reflectCam` 渲染的 `RGBA16F` 平面反射纹理）
- 主视口：`Forward.xml` + `BloomHDR`（建议 `BloomHDRThreshold = 1.25`，`BloomHDRMix = (1.0, 0.05..0.24)`）。

### 必查避坑清单（已固化到本 Skill 的生成模板中）

1. **严禁占用贴图槽位 6 (`ENVCUBE`) 绑定 2D 贴图**：
   - UrhoX 把槽位 6 保留给立方体环境贴图 `ENVCUBE`；把 `background.png` 或 `repair.png` 绑到槽位 6 会采样出全零死黑块。
   - 正确做法：在 Lua 中按平面直接绑定到 `TU_DIFFUSE`（槽位 0）：
     ```lua
     local diffName = back and 'reverse'
       or (name == 'sky' and 'background'
       or (name == 'figure' and 'repair' or 'print'))
     texture(m, TU_DIFFUSE, diffName)
     texture(m, TU_NORMAL, back and 'finish' or 'mask')
     if not back then
       texture(m, TU_SPECULAR, 'light')
       texture(m, TU_EMISSIVE, 'phase')
     end
     ```
2. **每张卡必须使用独立/递增的 Shader 文件名破除 Metal 编译缓存**：
   - UrhoX 按着色器名缓存编译后的 Metal/GLSL 二进制。每次生成新卡或修改 BLGL 代码，都应使用唯一 Shader 名（如 `FoilCardFront_<CardId>V1.glsl`），并同步写入 `Foil/{sky,figure,blade,frame,chips}.xml`。
3. **锁死 `FRAME_PLATE` 防文字与边框重影**：
   - `FRAME_PLATE` 永远不走视差偏移（`z = 0`），只采样 `m.a`；`CHIPS_PLATE` 只采样 `m.b`，二者零交集，彻底消除标题与边框双影。
4. **3D 浮空阴影与 `glow` 联动衰减**：
   - `BACKGROUND_PLATE` 接收 `max(upper.r, upper.g)` 投射阴影，`FIGURE_PLATE` 接收 `upper.g` 武器投影。
   - **必须**同时用阴影系数衰减自发光：`glow *= mix(1., sh, .75);`，否则 `BloomHDR` 会在高亮度背景上把立体阴影洗白。
5. **有界线性 HDR 反色调映射**：
   - 镭射与印刷叠色在 sRGB 空间合成后，通过 `linearInk = proof * (.068 + .30 * proof) / (1.15 - proof)` 转线性 HDR 再叠加 `glow * (bloom * .24)`，确保在 `BloomHDR + ACES` 下保持浓郁宝石对比不过曝。
6. **macOS Metal 录屏避坑**：
   - `graphics:TakeScreenShot()` 在 UrhoX bgfx/Metal 下会返回全黑零数据；如需录制实机 60 帧动图，使用 `Foil/record_mode.txt` 门控逐帧冻结 + PTY 监听 `REC_READY <i>` + `screencapture -x -o -l $wid`。

---

## 2. WebGL2 单 Pass 影盒视差数学

在卡片局部空间计算逐像素视线射线 `viewDir = normalize(vLocalCam - vLocalPos)`：

```glsl
vec2 baseUv = vec2(st.x, 1.0 - st.y);
vec3 viewDir = normalize(vLocalCam - vLocalPos);
vec2 raySlope = vec2(-viewDir.x, viewDir.y) / max(viewDir.z, 0.42);
vec2 rayUv = raySlope * vec2(1.0, 0.667) * uDepth;

vec2 uvFrame  = baseUv;
vec2 uvWeapon = clamp(baseUv + rayUv * 0.014, vec2(0.002), vec2(0.998));
vec2 uvFig    = clamp(baseUv + rayUv * 0.032, vec2(0.002), vec2(0.998));
vec2 uvBg     = clamp((baseUv - 0.5) * 0.92 + 0.5 + rayUv * 0.088, vec2(0.002), vec2(0.998));
```

严格按由远及近 6 步合成：

1. 深景 `background.png`（0.92 微缩放防倾角露边）+ 角色与武器柔化立体投影
2. 中景 `repair.png`（`mask.r`）+ 武器在角色上的投影
3. 前景武器 `print.png`（`mask.g`）
4. `z=0` 边框投射到影盒内壁的凹陷阴影
5. 锁死 `z=0` 的外框与铭牌（`mask.a`）+ 悬浮晶碎（`mask.b`）
6. 多频段彩虹衍射扫光 + 棱镜星芒（人脸 UV 区域零反光保护）

### 浏览器离线打开说明

- 直接双击 `file://.../web/index.html` 时，现代浏览器的 CORS 策略会拦截本地 `../textures/*.png` 上传到 WebGL 纹理。
- 推荐方式一：在输出目录启动静态服务 `python3 -m http.server 8765` 后访问 `http://127.0.0.1:8765/web/`。
- 推荐方式二：编译时附加 `--standalone-html`，直接双击打开 `web/standalone.html` 即可离线互动。
