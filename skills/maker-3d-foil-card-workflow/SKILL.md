---
name: maker-3d-foil-card-workflow
description: 制作或复用 TapTap Maker「3D 立体炫卡」全套自定义模板（标准 5 层真景深炫卡、3D 破空大招入场、双形态红眼觉醒闪卡、多卡塔罗扇形展台与飞舞卡牌粒子特效）：用户只需替换设计稿并点击去背景/变体，一条命令即可编译 9 通道贴图、36 帧无缝视差精灵表、交互式 WebGL2 预览页及 UrhoX 原生 BLGL Shader 资产包。适用于集换式闪卡、SSR/UR 抽卡展示、卡牌游戏特效工坊，不用于常规 3D GLB 建模或普通 UI 切图。
---

# 3D 立体炫卡 · 换图即产标准工作流

本 Skill 配套 `templates/custom/` 下的 **7 套独立产品化画布自定义模板 ZIP**，覆盖 3D 全息炫卡、破空大招入场、卡牌扇形轮转 UI、双形态觉醒、飞舞扑克粒子、五档金属品质框与 UrhoX 原生金属炫卡的完整链路（卡背 A-D 与通用品质框已内置为 Skill 默认能力，不再单独占模板位）。
画布负责管理设计稿与 AI 变体节点（用户替换设计稿即自动标脏下游）；本 Skill 负责把设计稿一键编译为可拖拽 3D 交互预览、无缝视差精灵表与 UrhoX 原生运行时资产包。

核心参考规范（修改贴图通道或 Shader 前阅读）：

- 贴图通道契约、AI 提示词与跨平台抠图规范：[texture-contract-and-pipeline.md](references/texture-contract-and-pipeline.md)
- UrhoX BLGL 避坑规则与 WebGL2 影盒数学：[urhox-and-webgl2-shader-guide.md](references/urhox-and-webgl2-shader-guide.md)

---

## 1. 官方「卡牌」分类模板矩阵（8 套内置官方模板）

在 Maker 制造工作台「自由画布 → 模板库 → **卡牌**」分类中直接使用，全部示例资源已入库 `resources/maker-demo/` 并托管至公司 CDN：

| 官方模板 ID（`assetPresetData.json`）  | 展示形式                  | 适用场景                                                           | 真实可执行流程要点                                                                                                                             | 最终交互成品                                                                    |
| -------------------------------------- | ------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `7e1cb6ad-732f-4dc3-a951-000000000036` | 16:9 章节手记             | **卡牌专场：全息与金属炫卡展示手记**（同「星潮绘卷」多章节导览）   | 5 章节可播放展示：全息炫卡 / 卡牌动画入场 / 轮转与飞牌动效 / 双形态觉醒 / 品质框与金属炫卡                                                     | 一册逛完 7 类效果 + 一键切完整画布                                              |
| `7e1cb6ad-732f-4dc3-a951-000000000037` | 3 槽动态                  | **全息炫卡**（塔拉拉示范：5层真景深 / 5层景深炸层 / 复古黑金卡背） | `① 正面原画 → ② L1 纯净深景(edit_image) + ③ 复古黑金卡背(可选) → ④ 5 层景深分解 + ⑤ 镭射 4 通道 → ⑥ 全息炫卡成品`                              | `web/index.html` + UrhoX `assets/Foil/`                                         |
| `7e1cb6ad-732f-4dc3-a951-000000000038` | 3 槽动态（36 帧 / 3.6s）  | **卡牌动画入场**（圣翼示范 · 官方序列帧链路）                      | `① 原画（圣翼）→ ② 纯净深景 + ③ 纯黑底起手帧 → ④ video-source (Seedance 2.0 4s) → ⑤ sequence (16 帧智能去黑底透明序列帧) → ⑥ 圣翼破空融框成品` | `web/entrance.html` + `ult_sequence.png`                                        |
| `7e1cb6ad-732f-4dc3-a951-000000000039` | 1 槽轮播（80 帧 / 8.0s）  | **卡牌扇形轮转 UI 动效**（Maker 原版 `LuaTween.lua` 驱动）         | `①②③ 卡面 + ④ 卡背 → ⑤ 原版 LuaTween.lua 4 轨配方(fan/rotate/flip/burst) → ⑥ Fengari/UrhoX 同源实机`                                           | `web/gallery_ui.html` + `urhox/scripts/{LuaTween,Motion,CardMotionRecipes}.lua` |
| `7e1cb6ad-732f-4dc3-a951-000000000040` | 3 槽动态                  | **卡牌双形态觉醒**（常态 / 火环变身 / 红眼觉醒）                   | `① 常态原画 A → ② 同构图觉醒原画 B(edit_image) + ③ 共享纯净深景 → ④ 遮罩通道校验 → ⑤ 火环径向变身成品`                                         | `web/awakening.html`                                                            |
| `7e1cb6ad-732f-4dc3-a951-000000000041` | 1 槽轮播（48 帧 / 5.33s） | **飞舞扑克与卡牌粒子**（Maker 原版 `LuaTween.lua` 驱动）           | `① 卡背 + ②③④ 卡面池 → ⑤ 原版 LuaTween.lua 3 轨飞牌配方(星爆/斜向/环形) → ⑥ 同源实机`                                                          | `web/flying_cards_fx.html` + `urhox/scripts/CardMotionRecipes.lua`              |
| `7e1cb6ad-732f-4dc3-a951-000000000042` | 1 槽五档                  | **五档品质框**（N 白银 → UR 金属暗金）                             | `① 暗黑银白兵器原画 → ② 拉丝暗金属底板(edit_image) → ③ 金属 4 通道 → ④ N/R/SR/SSR/UR 五档联动`                                                 | `web/index.html?style=cyber&rarity=n\|r\|sr\|ssr\|ur`                           |
| `7e1cb6ad-732f-4dc3-a951-000000000043` | 3 槽动态（24/24/20 帧）   | **金属质感炫卡**（影刃 5 档 / 360° 蚀刻卡背 / 枪手液态铬）         | `① 兵器原画 → ② 拉丝底景 + ③ 蚀刻金属卡背 → ④ 金属 4 通道贴图包 → ⑤ UrhoX 5 档实机 + ⑥ 360° 卡背实机`                                          | UrhoX 原生 `assets/Foil/` Shader 包 + `web/index.html?style=cyber`              |

---

## 2. 最简换图产出 3 步闭环

### 路径 A：单体炫卡 / 破空入场 / 双形态觉醒

1. **替换输入设计稿**：
   - 用户在画布模板分组内替换最左侧 `①`（2:3 竖版原画；若为双形态觉醒模板，可同时替换 `② 觉醒形态原画 B`，或直接运行其 AI 变体节点保持姿势像素对齐）。
   - 画布会自动将依赖 ① 的下游节点（纯净背景、卡背、觉醒 B 形态）标为「待更新」。
2. **生成纯净深景背景（必填）与可选卡背**：
   - 运行 `② 纯净深景背景` 节点，让 AI 移除主体、武器、漂浮装饰与边框并无缝补全四边深景（**严禁直接把原画模糊当背景**，否则 3D 倾斜时会严重露馅）。
   - 若需要定制卡背，替换或运行 `②-可选 卡背设计`；若跳过，编译脚本会自动按 `--style-preset` 合成对应的博物馆级高精卡背（共 6 套风格可选）。
3. **一条命令编译 + 原位回导画布**：
   调用 `scripts/build_foil_card.py`（优先复用 `taptap-maker python path`，仅需 Pillow + NumPy）：

   ```bash
   python3 <Skill目录>/scripts/build_foil_card.py \
     --front "<① 正面原画绝对路径>" \
     --bg "<② 纯净深景绝对路径>" \
     --out "<项目目录>/assets/FoilCard/<卡片英文短名>" \
     --card-id "<卡片英文短名，如 dragon_knight>" \
     --title "<卡片中文标题>" \
     --style-preset fantasy \
     --edge-style auto \
     --rarity ssr
   ```

   常用扩展参数：
   - `--style-preset fantasy|cyber|chibi|otome`：切换材质与受光预设（经典奇幻暗金 / 液态铬金属科技 / Q版3D糖果搪瓷 / 乙女向低过曝丝绒护脸）。
   - `--edge-style auto|gothic-gold|gothic-silver|cyber-milled|pearl-twist`：切换 4 款精雕圆角/倒角 3D 金属侧边；`auto` 自动随风格匹配。
   - `--back "<卡背图绝对路径>"` 或 `--back-style auto|obsidian-astrolabe|emerald-arch|amethyst-serpent|cyber-chrome|chibi-candy|otome-velvet`：传入自定义卡背，或省略 `--back` 让脚本程序化生成 2× 超采样高精卡背。
   - `--rarity none|n|r|sr|ssr|ur`：默认通用品质电光框档位（标准五档：N 白银 / R 翠绿 / SR 钴蓝 / SSR 史诗紫 / UR 金属暗金，外浮独立电光边框不污染卡心，支持 `⬆ 升阶` 动效）。
   - `--dark-matte auto|force|off`：默认 `auto`；当原画为纯黑底武器/特效图且前景遮罩困住暗洞时，自动执行金属核心保底 + 封闭微孔回填 + 外围发光能量丝带去黑洞与去黑边（un-premultiply），消除黑底残留。
   - `--refresh-only`：唯一合法的下游同步与刷新入口（传入 `--out <卡片目录>` 即可从 `textures/` 与 `manifest.json` 统一同步 WebGL2、UrhoX `assets/Foil/` 贴图与 Shader、重新生成 `qa_review.png` 并强制通过 SHA-256 与零占位符断言；**严禁手工单改 `textures/` 或正则覆盖 `web/index.html`**）。
   - `--attach-render <实机截图.png>`：把真实 WebGL2 或 UrhoX 实机截屏嵌入 `qa_review.png` 第 3 格，形成「原画 | 亮蓝底抠图 | 实机渲染」1:1 三联审核图。
   - `--front-b "<② 觉醒原画 B 绝对路径>"`：启用 `web/awakening.html` 双形态点击火环变身。
   - `--ult-video "<4秒黑底首尾帧大招 MP4>"`：将外部生成的实景大招视频（如 MiniMax H3 `--ratio adaptive`）拷贝至 `textures/ult_video.mp4` 并自动接入 `web/entrance.html` 第 2 幕；**不传时仍自动播放纯 WebGL2 程序化大招（`?style=void|holy|prism`）**。
   - `--face-uv 0.50,0.24`（或 `auto` / `none`）：精确指定人脸保护中心，防止角色面部起油光；双人卡可在 `--spec` 中额外写 `"extraFaceUVs": [[u2, v2]]`。
   - `--foreground-mask <灰度PNG>` / `--weapon-mask <灰度PNG>`：强刀光横穿暗色服饰或特殊异形前景时，覆盖自动抠图遮罩。
   - `--standalone-html`：额外输出单文件离线版 `web/standalone.html`。

### 路径 B：多卡塔罗展台 + 飞舞卡牌粒子特效

当项目 `assets/FoilCard/` 下已有 2 张及以上已编译炫卡时，执行一条命令即可聚合：

```bash
python3 <Skill目录>/scripts/build_card_gallery.py \
  --foil-root "<项目目录>/assets/FoilCard" \
  --gallery-id studio_gallery \
  --title "卡牌专场 · 塔罗扇形轮转与 UI 动效展台"
```

产出 `studio_gallery/web/gallery_ui.html`、`studio_gallery/web/flying_cards_fx.html`（支持 `?preset=burst|sweep|orbit`）与封面 `preview_gallery_poster.png`，按第 4 节原位导入画布即可。

---

## 3. 三层硬门禁与视觉质检规范（Build & Visual QA Gate）

每次编译或修改任意贴图/模板后、回导画布或交付用户前，**必须依次通过以下 3 层硬门禁**：

### 门禁 1：构建期自动硬断言（脚本强制，不通过即失败退出）

1. **单一入口刷新（SSOT）**：修改任何遮罩/贴图/模板后，一律通过 `build_foil_card.py` 全量编译或 `--refresh-only --out <目录>` 刷新，**严禁直接手改 `web/index.html` 或单边覆盖 `textures/` 而不同步 `urhox/assets/Foil/`**。
2. **SHA-256 跨端贴图一致**：构建结束自动校验 `textures/` 与 `urhox/assets/Foil/` 全部共享贴图哈希 100% 一致（`qa.textureSyncOk === true`）。
3. **零模板占位符残留**：构建结束自动扫描所有 `web/*.html`、`urhox/scripts/*.lua`、`urhox/assets/Shaders/BLGL/*.glsl`，确保 `{{` 出现次数严格为 `0`（`qa.unresolvedPlaceholders === 0`）。
4. **数值指标预警**：检查 `manifest.json` 的 `qa` 字段：
   - `darkVoidRatio > 6%`（前景 `mask.r` 内残留大片黑底空隙）→ 用 `--dark-matte force` 重跑；
   - 非 `cyber` 风格 `printDiffRecall < 72%`（原画主体显著区域漏抠）→ 检查是否缺腿/缺武器/漏前景装饰，必要时补 `--foreground-mask` 重跑。

### 门禁 2：单卡高清三联图审核（严禁看缩略拼图签收）

每次出卡自动生成高清三联图 **`qa_review.png`**（`1620×860`，每格 `540×810`：**左：原画设计稿 `print.png`｜中：高反差亮蓝底抠图图｜右：4 通道掩码或 `--attach-render` 传入的实机渲染图**），同时配合 `preview_layers_overview.png` 逐卡核查。

- **严禁把多卡低分辨率总览拼图（如 10×4 缩略联系图）作为视觉签收依据**，也**严禁在不对照原画 `print.png` 的情况下盲审实机渲染图**。

### 门禁 3：四项一票否决清单（任一项不通过立即打回，禁止写入画布）

1. **对照左图（原画）查主体完整度**：头、四肢、鞋靴、武器、宠物、漂浮前景是否 100% 保留无腰斩或缺失？（若强刀光截断下半身，用 AI 精抠全身遮罩经 `--foreground-mask` 重跑。）
2. **看中图（亮蓝底抠图）查黑洞与脏边**：人物与武器/特效光丝之间是否存在大片黑色空隙或暗色脏边？（若有，启用 `--dark-matte force` 自动去黑洞与 un-premultiply。）
3. **看右图（实机渲染）查边框、护脸与过曝**：确认无外围暗黑矩形框、无整卡或 UR 暗金过曝泛白、无角色面部起油光、无文字裁切。
4. **真实交互点击验证**：如修改了交互页面，必须在真实浏览器中逐个点击可见按钮（品质药丸、`⬆ 升阶`、正背翻转、炸层），确认像素与状态真实变化且 `console.error = 0`、`pageerror = 0`。

---

## 4. 原位回导画布（保留排版、分组与连线）

回导时**严禁直接修改 `.maker/` 文件**，统一使用 CLI 原位更新并每次先 `inspect` 取最新 `revision`：

1. **更新 `③ 立体分层质检`**（以及可选更新生成的 `textures/reverse.png` 到 `②-可选 卡背`）：
   ```bash
   taptap-maker canvas replace-image --target-dir "<项目>" \
     --page-id "<PAGE>" --canvas-id "<CANVAS>" --revision "<REV>" \
     --input '{"id":"<③节点ID>"}' --file "<输出目录>/preview_layers_overview.png" --json
   ```
2. **更新 `④ 交互成品卡`**（从 `manifest.json` 取出 `frameSetInfo`；若为破空入场模板把 `interactivePreviewPath` 改为 `.../web/entrance.html?style=void`；若为双形态觉醒模板改为 `.../web/awakening.html`；写临时 JSON 仅含 `targetId`、`title`、`frameSetInfo`，**不要传 `kind`**）：
   ```bash
   taptap-maker canvas import --target-dir "<项目>" \
     --page-id "<PAGE>" --canvas-id "<CANVAS>" --revision "<REV>" \
     --input-file "<含 targetId 与 frameSetInfo 的 JSON>" \
     --file "<输出目录>/preview_foil_anim.png" --json
   ```
3. **设置自定义画布背景（可选）**：
   ```bash
   taptap-maker canvas set-background --target-dir "<项目>" \
     --page-id "<PAGE>" --canvas-id "<CANVAS>" --revision "<REV>" \
     --input '{"assetPath":".maker/canvases/images/<背景图>.png","opacity":0.82,"blur":0}' --json
   ```

---

## 5. 打包新自定义模板 ZIP

如需将任意新卡重新打包成可分享的 `.maker-template.zip`，调用 `scripts/build_custom_template_zip.py`：

```bash
# 支持 --mode foil | entrance | awakening | gallery
python3 <Skill目录>/scripts/build_custom_template_zip.py \
  --mode foil \
  --front "<① 原画>" --bg "<② 底图>" --back "<②-可选 卡背>" \
  --layers-overview "<③ 分层质检>" --anim-sheet "<④ 精灵表>" \
  --manifest "<manifest.json>" \
  --out "<输出路径>/my-foil-card.maker-template.zip"
```
