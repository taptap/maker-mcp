# 3D 立体炫卡 · 全息镭射闪卡画布自定义模板

本方案将 3D 多层视差全息闪卡流程沉淀为 TapTap Maker 画布**自定义模板**与配套 Skill [`maker-3d-foil-card-workflow`](../skills/maker-3d-foil-card-workflow/SKILL.md)，让用户只需替换一张 2:3 竖版卡面设计稿，就能直接产出画布内循环预览的 3D 动效、交互式 WebGL2 3D 预览页，以及可直接接入 UrhoX 游戏的 8 贴图 + BLGL 着色器资产包。

## 为什么先作为画布自定义模板交付

- 官方内置画布模板要求示例素材完成无损压缩并手工上传至公司 CDN 后方可通过打包校验（见 [MAKER_DEMO_RESOURCES.md](MAKER_DEMO_RESOURCES.md)）。
- 作为自定义模板（`templates/custom/3d-foil-card.maker-template.zip`）交付，可立即在任意本地项目中通过「添加模板 → 导入 ZIP」或 CLI `canvas import-template` 导入使用，不阻断 `npm run build`，也随时可通过上传示例媒体到 CDN 升级为官方内置模板。

## 模板结构（从左到右 4 步直线流水线 + 1 支线）

| 位置                | 卡片                                    | 节点类型    | 职责                                                                                                           |
| ------------------- | --------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------- |
| 主线第 1 列         | `① 原画设计稿（替换此图即换卡）`        | `image`     | 2:3 竖版原画入口，替换或重绘此图即切换整张卡片                                                                 |
| 主线第 2 列         | `② 纯净深景背景（AI 移除人物与边框）`   | `image`     | 连线 `① → ②`（`image-variant`），通用提示词移除人物/武器/外框并四边延展纯净深景                                |
| 主线第 3 列         | `③ 立体分层拆解（深景·主角·武器·高光）` | `image`     | 连线 `② → ③`（`workflow-step`），中文 2×2 拆解图直观展示深景、主体抠图、景深分层与镭射高光+人脸保护环          |
| 主线第 4 列         | `④ 3D 立体炫卡成品（36 帧实时视差）`    | `animation` | 连线 `③ → ④`（`workflow-step`），36 帧（`6×6`、`288×384`、12 FPS）无缝循环 3D 视差镭射预览精灵表，兼作模板封面 |
| 第 2 列下方（可选） | `②-可选 豪华卡背（不重绘则自动生成）`   | `image`     | 连线 `① → ②-可选`（`image-variant`），跟随正面主题生成卡背；跳过时脚本自动程序化生成配色星盘卡背               |
| 第 3-4 列下方       | `使用说明`                              | `note`      | 3 步替换与产出说明                                                                                             |

## 使用步骤

1. **导入自定义模板**：
   - 在自由画布点击「添加模板 → 导入 ZIP」，选择 `templates/custom/3d-foil-card.maker-template.zip`；
   - 或用 CLI 无弹框导入：
     ```bash
     taptap-maker canvas import-template \
       --target-dir "<项目绝对路径>" \
       --file "<仓库路径>/templates/custom/3d-foil-card.maker-template.zip"
     ```
2. **添加模板并替换设计稿**：
   - 在模板库「我的模板」点击「使用模板」实例化到画布，示例效果可直接播放查看。
   - 替换 `① 卡面原画设计稿`，画布会自动把 `②` 和 `③` 标为待更新。
   - 重新生成 `② 纯净深景底图`（必填）与 `③ 豪华卡背设计`（可选）。
3. **编译新卡并回导画布**：
   - 让 AI 按 `maker-3d-foil-card-workflow` 运行 `scripts/build_foil_card.py`，产出目录位于 `<项目>/assets/FoilCard/<卡片名>/`。
   - 查看 `manifest.json` 告警与 `preview_layers_overview.png` 质检，再把新生成的 `④` 质检图和 `⑤` 36 帧动画卡回导更新到画布。

## 核心能力与已知边界

- **跨平台自动分层**：macOS 优先启用 Apple Vision `VNGenerateForegroundInstanceMaskRequest` 发丝级前景抠图并融合背景差分补洞；Windows/Linux 自动回退为原图与纯净底图感知差分抠图，零模型下载依赖。
- **零硬编码自适应**：自动识别细金线框 / 厚巴洛克塔罗框 / 满画幅无框、主色系（`ice` / `gold` / `crimson` / `emerald` / `prism`）及人脸零反光保护中心；也可通过 `--spec card_spec.json` 或 `--weapon-mask` 精确微调斜向长兵器与悬浮碎片。
- **双端预览与引擎接入**：
  - `web/index.html`：交互式 WebGL2 3D 影盒预览（支持鼠标拖拽旋转与深度/炫光滑块；本地 `file://` 双击受 CORS 限制时可起 `python3 -m http.server` 或加 `--standalone-html` 生成离线单文件 `web/standalone.html`）。
  - `urhox/`：直接输出 8 张 `1024×1536` 贴图、按卡独立命名的 `FoilCardFront_<CardId>V1.glsl`（防止 UrhoX Metal Shader 二进制缓存冲突）、配套 XML 与 `FoilCardShowcase.lua` 参考脚本。
- **当前限制**：画布内暂不提供内嵌 WebGL 节点，因此画布卡片使用纯 NumPy 确定性渲染的 36 帧无缝循环精灵表预览，完整 360° 拖拽翻面与实时滑块调节在 `web/index.html` 或 UrhoX Runtime 中体验。
