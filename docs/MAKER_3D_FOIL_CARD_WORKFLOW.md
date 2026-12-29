# 3D 立体炫卡 · 全息与金属闪卡官方画布模板

本方案将全息多层景深、破空入场动画、LuaTween 扇形轮转、双形态火环觉醒、飞牌粒子、五档品质框与金属质感炫卡沉淀为 TapTap Maker 官方画布模板分类 **「卡牌」** 与配套 Skill [`maker-3d-foil-card-workflow`](../skills/maker-3d-foil-card-workflow/SKILL.md)。用户只需在模板库添加对应模板并替换原画设计稿，再由 AI 按 Skill 流程编译，即可产出画布内沙盒 WebGL2 交互预览页与可直接接入 UrhoX 游戏的完整贴图/着色器/LuaTween 资产包。

## 官方「卡牌」模板清单

| 模板 ID                                | 模板名称                             | 用途与核心产出                                                                             |
| -------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `7e1cb6ad-732f-4dc3-a951-000000000036` | **卡牌专场：全息与金属炫卡展示手记** | 5 章节图文与动效总览手记，一册浏览 7 类商业级卡牌效果                                      |
| `7e1cb6ad-732f-4dc3-a951-000000000037` | **全息炫卡**                         | 替换原画 → 纯净深景底图 → 5 层景深与镭射 4 通道 → 编译 `web/index.html` 与 UrhoX 资产      |
| `7e1cb6ad-732f-4dc3-a951-000000000038` | **卡牌动画入场**                     | 替换原画 → 纯净底景与黑底起手 → Seedance 视频 → 透明序列帧 → 破空入场 `web/entrance.html`  |
| `7e1cb6ad-732f-4dc3-a951-000000000039` | **卡牌扇形轮转 UI 动效**             | 替换卡面与卡背 → `LuaTween.lua` 4 轨采样 → 扇形轮转/翻背/冲屏 `web/gallery_ui.html`        |
| `7e1cb6ad-732f-4dc3-a951-000000000040` | **卡牌双形态觉醒**                   | 替换常态原画 A → 生成同构图觉醒 B 与共享底景 → 火环径向变身 `web/awakening.html`           |
| `7e1cb6ad-732f-4dc3-a951-000000000041` | **飞舞扑克与卡牌粒子**               | 替换卡背与卡面池 → `LuaTween.lua` 3 轨采样 → 星爆/斜向/环形飞牌 `web/flying_cards_fx.html` |
| `7e1cb6ad-732f-4dc3-a951-000000000042` | **五档品质框**                       | 替换暗黑银白兵器原画 → 拉丝暗金属底板与 4 通道 → N/R/SR/SSR/UR 五档金属质感联动            |
| `7e1cb6ad-732f-4dc3-a951-000000000043` | **金属质感炫卡**                     | 替换暗黑银白兵器原画 → 拉丝底景、蚀刻卡背与 4 通道 → UrhoX 原生 Metal 实机资产             |

## 使用步骤

1. **从官方模板库添加模板**：
   - 在自由画布点击顶部 **「添加模板」**，切换到 **「卡牌」** 分类，选择所需模板并点击 **「使用模板」** 添加到画布。
   - 模板会直接带出示例效果；前置素材节点（原画、纯净底景、视频、序列帧）可在画布内直接替换或生成。
2. **替换设计稿并生成前置素材**：
   - 替换 `①` 原画入口卡片，画布会自动把下游节点标记为待更新。
   - 按连线生成纯净深景底图、可选卡背或入场视频/序列帧。
3. **由 AI 按 Skill 编译并回导画布**：
   - 让 AI 按 `maker-3d-foil-card-workflow` 执行 `scripts/build_foil_card.py`（或展台/飞牌模板调用 `scripts/build_card_gallery.py`），产出目录位于 `<项目>/assets/FoilCard/<卡片名>/`。
   - 核查 `manifest.json` 与质检拼图后，将成品回导到画布预览。
4. **（可选）导出与分享自定义模板包**：
   - 若要将项目内定制的新卡流程打包为 `.maker-template.zip` 分享给其他本地项目，运行 `scripts/build_custom_template_zip.py` 生成 ZIP 后，通过画布 **「添加模板 → 导入 ZIP」** 或 CLI 导入：
     ```bash
     taptap-maker canvas import-template \
       --target-dir "<项目绝对路径>" \
       --file "<自定义导出路径>/<模板名>.maker-template.zip"
     ```

## 核心能力与已知边界

- **跨平台自动分层**：macOS 优先启用 Apple Vision `VNGenerateForegroundInstanceMaskRequest` 发丝级前景抠图并融合背景差分补洞；Windows/Linux 自动回退为原图与纯净底图感知差分抠图，零模型下载依赖。
- **零硬编码自适应**：自动识别细金线框 / 厚巴洛克塔罗框 / 满画幅无框、主色系（`ice` / `gold` / `crimson` / `emerald` / `prism`）及人脸零反光保护中心；也可通过 `--spec card_spec.json` 或 `--weapon-mask` 精确微调斜向长兵器与悬浮碎片。
- **双端预览与引擎接入**：
  - **画布内嵌交互预览（本地控制台）**：动画卡片配置 `frameSetInfo.interactivePreviewPath` 后，本地控制台通过独立沙盒（`sandbox="allow-scripts"` + 响应级 `sandbox` CSP）与视口 LRU 池（上限 10 路）直接承载实时 WebGL2 交互预览；加载失败、超时或处于 Web 端时自动回退为静态/序列帧海报预览。
  - **独立 WebGL2 预览与 UrhoX 资产**：`web/` 下生成独立交互页（`index.html` / `entrance.html` / `gallery_ui.html` / `awakening.html` / `flying_cards_fx.html`）；`urhox/` 直接输出贴图、按卡独立命名的 GLSL 着色器、配套 XML、`FoilCardShowcase.lua` 与 `CardMotionRecipes.lua`。
- **平台边界**：当前 8 套「卡牌」官方模板标记为 `platforms: ["local"]`（最终编译步骤依赖本地 Skill 脚本）；Web 端模板库会自动隐藏该分类，已生成的序列帧与海报可在双端正常查看。
