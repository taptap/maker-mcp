#!/usr/bin/env python3
"""
Package compiled 3D Foil Card workflows into portable TapTap Maker Canvas
custom template ZIP archives (maker-canvas-template v1).

Supported --mode recipes:
  - foil      (default): Standard 5-layer 3D holographic foil card workflow
  - entrance           : 3D card ultimate entrance & card-frame fusion workflow
  - awakening          : Dual-form Red-Eye Awakening click-to-transform flash card
  - gallery            : Multi-card Tarot fan-arc UI gallery + flying cards VFX

The resulting ZIP can be imported directly via:
  - Canvas UI: 添加模板 -> 导入 ZIP
  - CLI: taptap-maker canvas import-template --target-dir <project> --file <zip>
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import uuid
import zipfile
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

PROMPT_FRONT = (
    "满画幅 2:3 竖版二次元集换式 SSR 闪卡原画设计稿，超清商业级卡牌立绘。"
    "主体为银白长发星穹女武神骑士少女，蓝宝石双眸，身着午夜深蓝与拉丝金奇幻铠甲与轻盈披风。"
    "前景斜持发光冰蓝星晶与古铜金蚀刻符文大剑，深景为宇宙极光与金色同心星盘光环，边缘漂浮细碎晶晶。"
    "四周带精致古铜金细线框与四角几何星饰，为角色轮廓留足呼吸空间，明暗宝石对比鲜明适合全息镭射印刷；"
    "严禁文字、数字与水印。"
)

PROMPT_ENTRANCE_FRONT = (
    "满画幅 2:3 竖版传奇兵器/角色 UR 闪卡原画设计稿，居中对称史诗构图。"
    "主体为悬浮于深空暗夜中的虚空星辰裂空长剑（或手持发光武器的单人英雄），剑身镶嵌紫金星晶与秘银符文，"
    "环绕轻盈能量弧光与零星碎晶，四周配精致细金边与四角星徽，主体轮廓清晰便于独立提取大招入场；"
    "严禁文字、数字与水印。"
)

PROMPT_AWAKEN_FRONT_A = (
    "满画幅 2:3 竖版二次元暗夜奇幻 UR 角色原画（常态形态 A），商业级全身动态立绘。"
    "黑蓝短发少女挥动紫金太刀，眼神冷静清澈，周围环绕冷蓝紫月影弧光与深邃哥特尖塔夜空背景，"
    "全身含双腿完整留在画面内，构图居中稳定以便制作同构图双形态觉醒变身；严禁文字与水印。"
)

PROMPT_AWAKEN_FRONT_B = (
    "基于参考常态原画 A，生成严格同构图、像素级对齐的【红眼觉醒形态 B】2:3 卡面原画。"
    "【绝对锁定】人物站姿、头身比例、面部位置、武器握持角度、相机焦距与构图裁切必须与原画 A 100% 重合，禁止移动人物位置或改换动作。"
    "【觉醒变化】将双眸变为炽烈发光猩红瞳孔并带一丝红光拖尾，服饰边缘与武器刀锋缠绕炽烈赤金火焰与黑红雷电裂纹，"
    "背景天空转为暗红日蚀血月与飞散火烬，光影更具压迫感与史诗张力；严禁文字、数字与水印。"
)

PROMPT_CLEAN_BG = (
    "基于参考卡面原画，重绘一张 100% 纯净无前景、无边框的 2:3 深景背景底图，"
    "严格保持原画的相机透视、构图纵深、光照方向与色彩氛围。"
    "【必须彻底移除】完整移除画面中的人物/生物主体（含头发、衣袍、翅膀与肢体）、"
    "手持武器/法杖/前景道具、悬浮在前景的碎晶/花瓣，以及整圈外框边框、四角纹章和任何文字或数字。"
    "【必须保留并无缝延展】完整保留并自然补全人物背后被遮挡的深景建筑、天空、星环、光束或自然环境，"
    "将纯净背景无缝延展至 2:3 画幅四条边缘，绝不留边框、文字或人物残影。"
)

PROMPT_CARD_BACK = (
    "参考正面卡面的世界观与主题色，设计一张满画幅 2:3 竖版博物馆级复古黑金鎏金精雕塔罗卡背。"
    "深邃压暗天鹅绒黑曜石/墨蓝卡心底纹（中心压暗留足呼吸空间让细金纹样极致跳脱），"
    "外圈配锐利拉丝古铜金双层细线框与新艺术风格尖顶拱门，四角缠绕对称植物藤蔓、新月星芒与细金珠点，"
    "正中悬浮一枚精密对称鎏金星盘/神圣徽记与微光宝石核心，整体呈现高精烫金浮雕质感；"
    "严禁出现任何文字、字母、数字或水印。"
)

NOTE_FOIL = (
    "【从左到右 3 步：换设计稿即产 5 层真景深 3D 炫卡】\n"
    "1. 替换最左侧「① 正面原画设计稿」（支持奇幻、金属科技、Q版3D搪瓷、乙女向等任意 2:3 卡面）。\n"
    "2. 点击运行「② 纯净深景背景」移除主体与边框；有背面稿可替换「②-可选 卡背设计」，留空则由 AI 或脚本按风格自动配卡背。\n"
    "3. 对 AI 说：「用 maker-3d-foil-card-workflow 编译这张炫卡」，自动产出 5 层真景深、360°拖拽、5层炸层、4款精雕金属侧边及 R/SR/SSR/UR 电光品质框。"
)

NOTE_ENTRANCE = (
    "【从左到右 3 步：换卡面即产 3D 破空大招入场】\n"
    "1. 替换「① 主体卡面原画」（推荐单把武器或单人全身持武立绘，构图完整不裁腿）。\n"
    "2. 点击运行「② 纯净深景背景」移除主体与边框；如需真视频大招，可另用视频模型以黑底主体为首尾帧生成 4 秒大招 MP4。\n"
    "3. 对 AI 说：「用 maker-3d-foil-card-workflow 编译破空入场（可选附 --ult-video）」，即可在 ④ 号卡观看 4 幕大招入场与融框演出（未传视频时自动播放内置 3D 特效大招）。"
)

NOTE_AWAKENING = (
    "【从左到右 3 步：换卡面即产双形态红眼觉醒闪卡】\n"
    "1. 替换「① 常态原画 A」（2:3 竖版角色立绘）。\n"
    "2. 依次运行「② 觉醒形态原画 B」（也可直接上传你画好的 B 形态稿，保持同构图对齐）与「②-下 纯净深景背景」。\n"
    "3. 对 AI 说：「用 maker-3d-foil-card-workflow 编译双形态觉醒闪卡（带 --front-b）」，即可在 ④ 号卡点击任意位置触发 4 层火环径向变身。"
)

NOTE_GALLERY = (
    "【2 步把多张 3D 炫卡组装成塔罗展台与飞牌粒子特效】\n"
    "1. 先使用单卡模板在项目中编译 2 张及以上 3D 炫卡（保存在 assets/FoilCard/ 下），也可把左侧样卡替换为你的展示卡面。\n"
    "2. 对 AI 说：「用 maker-3d-foil-card-workflow 刷新塔罗展台与飞牌特效」，脚本会自动汇总全部已编译炫卡，生成支持 180° 翻背、UR 电光选中框、⚡冲屏转场的扇形展台及 3 套飞舞扑克/塔罗粒子演出。"
)


def encode_image_bytes(path: Path, max_side: int | None, as_jpeg: bool = False) -> tuple[bytes, str]:
    im = Image.open(path)
    if max_side and max(im.size) > max_side:
        scale = max_side / max(im.size)
        im = im.resize(
            (max(1, int(round(im.size[0] * scale))), max(1, int(round(im.size[1] * scale)))),
            Image.Resampling.LANCZOS,
        )
    buf = io.BytesIO()
    if as_jpeg:
        im.convert("RGB").save(buf, format="JPEG", quality=92, optimize=True, progressive=True)
        return buf.getvalue(), ".jpg"
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue(), ".png"


def render_flying_cards_poster(card_paths: list[Path], out_w: int = 960, out_h: int = 600) -> bytes:
    """Synthesize a crisp 16:10 flying-cards vortex cover JPEG for the standalone gallery template."""
    bg = Image.new("RGB", (out_w, out_h), (8, 11, 20))
    dr = ImageDraw.Draw(bg)
    cx, cy = out_w // 2, out_h // 2
    for r, col in [(290, (34, 42, 68)), (220, (56, 48, 30)), (145, (74, 58, 34))]:
        dr.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col, width=2)

    specs = [
        (0, -290, -105, 0.52, -32),
        (1, 295, -110, 0.54, 28),
        (2, -310, 125, 0.56, -18),
        (0, 315, 118, 0.58, 22),
        (1, -170, -50, 0.72, -16),
        (2, 175, -35, 0.74, 15),
        (0, 0, 18, 0.90, -4),
    ]
    loaded = [Image.open(p).convert("RGBA") for p in card_paths if p.exists()]
    if loaded:
        base_w, base_h = 190, 285
        for idx, ox, oy, sc, ang in specs:
            im = loaded[idx % len(loaded)].resize(
                (max(1, int(base_w * sc)), max(1, int(base_h * sc))),
                Image.Resampling.LANCZOS,
            )
            rot = im.rotate(ang, resample=Image.Resampling.BICUBIC, expand=True)
            bg.paste(rot, (int(cx + ox - rot.width / 2), int(cy + oy - rot.height / 2)), rot)

    buf = io.BytesIO()
    bg.save(buf, format="JPEG", quality=92, optimize=True, progressive=True)
    return buf.getvalue()


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build a portable Maker Canvas custom template ZIP for 3D Foil Card workflows.")
    p.add_argument(
        "--mode",
        choices=["foil", "entrance", "awakening", "gallery"],
        default="foil",
        help="Template workflow recipe (default: foil)",
    )
    p.add_argument("--front", default=None, help="Front sample card image (required for foil/entrance/awakening)")
    p.add_argument("--front-b", default=None, help="Awakened Form B sample image (required for awakening)")
    p.add_argument("--bg", default=None, help="Clean background sample image (required for foil/entrance/awakening)")
    p.add_argument("--back", default=None, help="Card back sample image (required for foil)")
    p.add_argument("--layers-overview", default=None, help="4-panel layers QA overview image")
    p.add_argument("--anim-sheet", default=None, help="36-frame 3D foil animation sprite sheet PNG")
    p.add_argument("--manifest", default=None, help="Compiled manifest.json containing frameSetInfo")
    p.add_argument("--gallery-cards", nargs="*", default=None, help="3 sample card front PNGs for --mode gallery")
    p.add_argument("--gallery-poster", default=None, help="Gallery poster PNG for --mode gallery")
    p.add_argument("--out", required=True, help="Destination .zip file path")
    p.add_argument("--name", default=None, help="Template display name")
    p.add_argument("--description", default=None, help="One-line template description")
    p.add_argument("--template-id", default=None, help="Optional fixed UUID for reproducible packaging")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    mode = args.mode

    # Keep exact legacy namespace for mode=foil so repeated builds keep identical deterministic UUIDs
    ns_map = {
        "foil": uuid.UUID("c7f9b2a4-61e0-4c9a-9f88-3d0f011c0000"),
        "entrance": uuid.UUID("c7f9b2a4-61e0-4c9a-9f88-3d0f011c0100"),
        "awakening": uuid.UUID("c7f9b2a4-61e0-4c9a-9f88-3d0f011c0200"),
        "gallery": uuid.UUID("c7f9b2a4-61e0-4c9a-9f88-3d0f011c0300"),
    }
    ns = ns_map[mode]

    asset_paths: dict[str, str] = {}
    archive_assets: dict[str, str] = {}
    media_blobs: dict[str, bytes] = {}

    def register_media_file(key: str, src_path: Path, max_side: int | None, as_jpg: bool = True) -> str:
        raw, ext = encode_image_bytes(src_path, max_side=max_side, as_jpeg=as_jpg)
        return register_media_bytes(key, raw, ext)

    def register_media_bytes(key: str, raw: bytes, ext: str) -> str:
        asset_uuid = str(uuid.uuid5(ns, f"asset:{key}"))
        logical_path = f".maker/canvases/images/canvas-{asset_uuid}{ext}"
        digest = hashlib.sha256(raw).hexdigest()
        media_entry = f"media/{digest}{ext}"
        asset_paths[key] = logical_path
        archive_assets[logical_path] = media_entry
        media_blobs[media_entry] = raw
        return logical_path

    def strip_interactive(fsi: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in fsi.items() if k != "interactivePreviewPath"}

    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []
    cover_node_id = ""

    if mode == "foil":
        for req in ("front", "bg", "back", "layers_overview", "anim_sheet", "manifest"):
            if not getattr(args, req):
                raise SystemExit(f"--mode foil requires --{req.replace('_', '-')}")
        manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        frame_set_info = strip_interactive(manifest["frameSetInfo"])
        template_id = args.template_id or str(uuid.uuid5(ns, "template:3d-foil-card:v1"))
        default_name = "3D 立体炫卡 · 全息镭射闪卡"
        default_desc = "替换正面原画 → 生成纯净深景与卡背 → 5 层真景深 3D 闪卡、精雕金属侧边与电光品质框"

        id_front = str(uuid.uuid5(ns, "node:front"))
        id_bg = str(uuid.uuid5(ns, "node:bg"))
        id_back = str(uuid.uuid5(ns, "node:back"))
        id_layers = str(uuid.uuid5(ns, "node:layers"))
        id_anim = str(uuid.uuid5(ns, "node:anim"))
        id_note = str(uuid.uuid5(ns, "node:note"))

        front_path = register_media_file("front", Path(args.front), 1536, True)
        bg_path = register_media_file("bg", Path(args.bg), 1536, True)
        back_path = register_media_file("back", Path(args.back), 1536, True)
        layers_path = register_media_file("layers", Path(args.layers_overview), 1400, True)
        anim_path = register_media_file("anim", Path(args.anim_sheet), None, True)
        front_version = f"image|{front_path}|manual-asset"

        nodes = [
            {
                "id": id_front,
                "type": "image",
                "title": "① 正面原画设计稿（必填·替换即换卡）",
                "x": 0,
                "y": 0,
                "width": 300,
                "height": 450,
                "assetPath": front_path,
                "generation": {
                    "prompt": PROMPT_FRONT,
                    "operation": "generate",
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_bg,
                "type": "image",
                "title": "② 纯净深景背景（AI 移除人物与边框）",
                "x": 380,
                "y": 0,
                "width": 300,
                "height": 450,
                "assetPath": bg_path,
                "referenceInput": {"includeSelf": False},
                "sourceSnapshot": {"nodeId": id_front, "version": front_version},
                "sourceSnapshots": [{"nodeId": id_front, "version": front_version}],
                "generation": {
                    "prompt": PROMPT_CLEAN_BG,
                    "operation": "variant",
                    "sourceImageId": id_front,
                    "sourceImageIds": [id_front],
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_layers,
                "type": "image",
                "title": "③ 立体分层拆解（深景·主角·武器·高光）",
                "x": 760,
                "y": 0,
                "width": 338,
                "height": 450,
                "assetPath": layers_path,
            },
            {
                "id": id_anim,
                "type": "animation",
                "title": "④ 3D 立体炫卡成品（360°拖拽 · 炸层 · 精雕侧边 · 品质框）",
                "x": 1180,
                "y": 0,
                "width": 300,
                "height": 489,
                "assetPath": anim_path,
                "frameSetInfo": frame_set_info,
            },
            {
                "id": id_back,
                "type": "image",
                "title": "②-可选 卡背设计（传背面稿，或留空由 AI 代设计）",
                "x": 380,
                "y": 530,
                "width": 300,
                "height": 450,
                "assetPath": back_path,
                "referenceInput": {"includeSelf": False},
                "sourceSnapshot": {"nodeId": id_front, "version": front_version},
                "sourceSnapshots": [{"nodeId": id_front, "version": front_version}],
                "generation": {
                    "prompt": PROMPT_CARD_BACK,
                    "operation": "variant",
                    "sourceImageId": id_front,
                    "sourceImageIds": [id_front],
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_note,
                "type": "note",
                "title": "使用说明",
                "x": 760,
                "y": 530,
                "width": 720,
                "height": 230,
                "text": NOTE_FOIL,
            },
        ]
        edges = [
            {"id": str(uuid.uuid5(ns, "edge:front-bg")), "from": id_front, "to": id_bg, "kind": "image-variant"},
            {"id": str(uuid.uuid5(ns, "edge:bg-layers")), "from": id_bg, "to": id_layers, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:layers-anim")), "from": id_layers, "to": id_anim, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:front-back")), "from": id_front, "to": id_back, "kind": "image-variant"},
        ]
        cover_node_id = id_anim

    elif mode == "entrance":
        for req in ("front", "bg", "layers_overview", "anim_sheet", "manifest"):
            if not getattr(args, req):
                raise SystemExit(f"--mode entrance requires --{req.replace('_', '-')}")
        manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        frame_set_info = strip_interactive(manifest["frameSetInfo"])
        template_id = args.template_id or str(uuid.uuid5(ns, "template:3d-card-entrance-fx:v1"))
        default_name = "3D 卡牌破空入场 · 武器/角色大招融合"
        default_desc = "替换武器或角色原画 → AI 去背景 → 4 幕破空大招入场与融框演出（可选接 4 秒实景大招视频）"

        id_front = str(uuid.uuid5(ns, "node:front"))
        id_bg = str(uuid.uuid5(ns, "node:bg"))
        id_layers = str(uuid.uuid5(ns, "node:layers"))
        id_anim = str(uuid.uuid5(ns, "node:anim"))
        id_note = str(uuid.uuid5(ns, "node:note"))

        front_path = register_media_file("front", Path(args.front), 1536, True)
        bg_path = register_media_file("bg", Path(args.bg), 1536, True)
        layers_path = register_media_file("layers", Path(args.layers_overview), 1400, True)
        anim_path = register_media_file("anim", Path(args.anim_sheet), None, True)
        front_version = f"image|{front_path}|manual-asset"

        nodes = [
            {
                "id": id_front,
                "type": "image",
                "title": "① 主体卡面原画（武器或角色·替换即换卡）",
                "x": 0,
                "y": 0,
                "width": 300,
                "height": 450,
                "assetPath": front_path,
                "generation": {
                    "prompt": PROMPT_ENTRANCE_FRONT,
                    "operation": "generate",
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_bg,
                "type": "image",
                "title": "② 纯净深景背景（AI 移除主体与边框）",
                "x": 380,
                "y": 0,
                "width": 300,
                "height": 450,
                "assetPath": bg_path,
                "referenceInput": {"includeSelf": False},
                "sourceSnapshot": {"nodeId": id_front, "version": front_version},
                "sourceSnapshots": [{"nodeId": id_front, "version": front_version}],
                "generation": {
                    "prompt": PROMPT_CLEAN_BG,
                    "operation": "variant",
                    "sourceImageId": id_front,
                    "sourceImageIds": [id_front],
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_layers,
                "type": "image",
                "title": "③ 立体分层质检（主体·武器·前景拆解）",
                "x": 760,
                "y": 0,
                "width": 338,
                "height": 450,
                "assetPath": layers_path,
            },
            {
                "id": id_anim,
                "type": "animation",
                "title": "④ 3D 破空大招入场成品（4幕编排 · 破空融框演出）",
                "x": 1180,
                "y": 0,
                "width": 300,
                "height": 489,
                "assetPath": anim_path,
                "frameSetInfo": frame_set_info,
            },
            {
                "id": id_note,
                "type": "note",
                "title": "使用说明",
                "x": 0,
                "y": 530,
                "width": 1480,
                "height": 175,
                "text": NOTE_ENTRANCE,
            },
        ]
        edges = [
            {"id": str(uuid.uuid5(ns, "edge:front-bg")), "from": id_front, "to": id_bg, "kind": "image-variant"},
            {"id": str(uuid.uuid5(ns, "edge:bg-layers")), "from": id_bg, "to": id_layers, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:layers-anim")), "from": id_layers, "to": id_anim, "kind": "workflow-step"},
        ]
        cover_node_id = id_anim

    elif mode == "awakening":
        for req in ("front", "front_b", "bg", "layers_overview", "anim_sheet", "manifest"):
            if not getattr(args, req):
                raise SystemExit(f"--mode awakening requires --{req.replace('_', '-')}")
        manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        frame_set_info = strip_interactive(manifest["frameSetInfo"])
        template_id = args.template_id or str(uuid.uuid5(ns, "template:3d-card-awakening:v1"))
        default_name = "3D 双形态觉醒闪卡 · 点击火环变身"
        default_desc = "替换常态原画 A → AI 同构图生成觉醒形态 B 与纯净深景 → 点击卡面触发 4 层湍流火环变身"

        id_front = str(uuid.uuid5(ns, "node:front"))
        id_front_b = str(uuid.uuid5(ns, "node:front_b"))
        id_bg = str(uuid.uuid5(ns, "node:bg"))
        id_layers = str(uuid.uuid5(ns, "node:layers"))
        id_anim = str(uuid.uuid5(ns, "node:anim"))
        id_note = str(uuid.uuid5(ns, "node:note"))

        front_path = register_media_file("front", Path(args.front), 1536, True)
        front_b_path = register_media_file("front_b", Path(args.front_b), 1536, True)
        bg_path = register_media_file("bg", Path(args.bg), 1536, True)
        layers_path = register_media_file("layers", Path(args.layers_overview), 1400, True)
        anim_path = register_media_file("anim", Path(args.anim_sheet), None, True)
        front_version = f"image|{front_path}|manual-asset"

        nodes = [
            {
                "id": id_front,
                "type": "image",
                "title": "① 常态原画 A（必填·替换即换卡）",
                "x": 0,
                "y": 0,
                "width": 300,
                "height": 450,
                "assetPath": front_path,
                "generation": {
                    "prompt": PROMPT_AWAKEN_FRONT_A,
                    "operation": "generate",
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_front_b,
                "type": "image",
                "title": "② 觉醒形态原画 B（AI 同构图变身，或直接替换）",
                "x": 380,
                "y": 0,
                "width": 300,
                "height": 450,
                "assetPath": front_b_path,
                "referenceInput": {"includeSelf": False},
                "sourceSnapshot": {"nodeId": id_front, "version": front_version},
                "sourceSnapshots": [{"nodeId": id_front, "version": front_version}],
                "generation": {
                    "prompt": PROMPT_AWAKEN_FRONT_B,
                    "operation": "variant",
                    "sourceImageId": id_front,
                    "sourceImageIds": [id_front],
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_layers,
                "type": "image",
                "title": "③ 立体分层质检（全身轮廓·护脸检查）",
                "x": 760,
                "y": 0,
                "width": 338,
                "height": 450,
                "assetPath": layers_path,
            },
            {
                "id": id_anim,
                "type": "animation",
                "title": "④ 3D 双形态觉醒闪卡成品（点击卡面火环变身）",
                "x": 1180,
                "y": 0,
                "width": 300,
                "height": 489,
                "assetPath": anim_path,
                "frameSetInfo": frame_set_info,
            },
            {
                "id": id_bg,
                "type": "image",
                "title": "②-下 纯净深景背景（AI 移除人物与边框）",
                "x": 380,
                "y": 530,
                "width": 300,
                "height": 450,
                "assetPath": bg_path,
                "referenceInput": {"includeSelf": False},
                "sourceSnapshot": {"nodeId": id_front, "version": front_version},
                "sourceSnapshots": [{"nodeId": id_front, "version": front_version}],
                "generation": {
                    "prompt": PROMPT_CLEAN_BG,
                    "operation": "variant",
                    "sourceImageId": id_front,
                    "sourceImageIds": [id_front],
                    "referenceImagePaths": [],
                    "parameters": {"model": "default", "resolution": "2K", "aspectRatio": "2:3", "assetConstraints": False},
                },
            },
            {
                "id": id_note,
                "type": "note",
                "title": "使用说明",
                "x": 760,
                "y": 530,
                "width": 720,
                "height": 230,
                "text": NOTE_AWAKENING,
            },
        ]
        edges = [
            {"id": str(uuid.uuid5(ns, "edge:front-b")), "from": id_front, "to": id_front_b, "kind": "image-variant"},
            {"id": str(uuid.uuid5(ns, "edge:front-bg")), "from": id_front, "to": id_bg, "kind": "image-variant"},
            {"id": str(uuid.uuid5(ns, "edge:bg-layers")), "from": id_bg, "to": id_layers, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:b-anim")), "from": id_front_b, "to": id_anim, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:layers-anim")), "from": id_layers, "to": id_anim, "kind": "workflow-step"},
        ]
        cover_node_id = id_anim

    else:  # gallery
        if not args.gallery_cards or len(args.gallery_cards) < 3 or not args.gallery_poster or not args.manifest:
            raise SystemExit("--mode gallery requires --gallery-cards (3 images), --gallery-poster, and --manifest")
        manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        frame_set_info = strip_interactive(manifest["frameSetInfo"])
        template_id = args.template_id or str(uuid.uuid5(ns, "template:3d-card-gallery-fx:v1"))
        default_name = "多卡塔罗展台 + 飞舞卡牌粒子特效"
        default_desc = "一键聚合多张已编译 3D 炫卡，生成塔罗扇形轮转展台（180°翻背/UR电光框/冲屏转场）与飞牌粒子特效"

        id_c1 = str(uuid.uuid5(ns, "node:card1"))
        id_c2 = str(uuid.uuid5(ns, "node:card2"))
        id_c3 = str(uuid.uuid5(ns, "node:card3"))
        id_gallery = str(uuid.uuid5(ns, "node:gallery"))
        id_flying = str(uuid.uuid5(ns, "node:flying"))
        id_note = str(uuid.uuid5(ns, "node:note"))

        c_paths = [Path(p) for p in args.gallery_cards[:3]]
        p1 = register_media_file("card1", c_paths[0], 1024, True)
        p2 = register_media_file("card2", c_paths[1], 1024, True)
        p3 = register_media_file("card3", c_paths[2], 1024, True)
        poster_path = register_media_file("poster", Path(args.gallery_poster), None, True)
        flying_bytes = render_flying_cards_poster(c_paths, out_w=960, out_h=600)
        flying_path = register_media_bytes("flying", flying_bytes, ".jpg")
        flying_fsi = {
            "fps": 12,
            "frameCount": 1,
            "width": 960,
            "height": 600,
            "columns": 1,
            "rows": 1,
            "autoPlay": True,
            "frames": [{"index": 0, "time": 0, "x": 0, "y": 0, "width": 960, "height": 600}],
        }

        nodes = [
            {
                "id": id_c1,
                "type": "image",
                "title": "① 展台样卡 A（替换为你的已编译炫卡）",
                "x": 0,
                "y": 0,
                "width": 220,
                "height": 330,
                "assetPath": p1,
            },
            {
                "id": id_c2,
                "type": "image",
                "title": "① 展台样卡 B（替换为你的已编译炫卡）",
                "x": 250,
                "y": 0,
                "width": 220,
                "height": 330,
                "assetPath": p2,
            },
            {
                "id": id_c3,
                "type": "image",
                "title": "① 展台样卡 C（替换为你的已编译炫卡）",
                "x": 500,
                "y": 0,
                "width": 220,
                "height": 330,
                "assetPath": p3,
            },
            {
                "id": id_gallery,
                "type": "animation",
                "title": "② 塔罗扇形轮转 UI 展台（180°翻背 · 电光框 · 冲屏转场）",
                "x": 800,
                "y": 0,
                "width": 720,
                "height": 480,
                "assetPath": poster_path,
                "frameSetInfo": frame_set_info,
            },
            {
                "id": id_flying,
                "type": "animation",
                "title": "③ 飞舞扑克与塔罗牌 3D 粒子特效（星爆 / 斜向 / 环绕）",
                "x": 800,
                "y": 530,
                "width": 720,
                "height": 480,
                "assetPath": flying_path,
                "frameSetInfo": flying_fsi,
            },
            {
                "id": id_note,
                "type": "note",
                "title": "使用说明",
                "x": 0,
                "y": 380,
                "width": 720,
                "height": 230,
                "text": NOTE_GALLERY,
            },
        ]
        edges = [
            {"id": str(uuid.uuid5(ns, "edge:c1-g")), "from": id_c1, "to": id_gallery, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:c2-g")), "from": id_c2, "to": id_gallery, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:c3-g")), "from": id_c3, "to": id_gallery, "kind": "workflow-step"},
            {"id": str(uuid.uuid5(ns, "edge:g-f")), "from": id_gallery, "to": id_flying, "kind": "workflow-step"},
        ]
        cover_node_id = id_gallery

    template = {
        "id": template_id,
        "name": args.name or default_name,
        "description": args.description or default_desc,
        "revision": 1,
        "platforms": ["local"],
        "cliOnly": True,
        "skills": ["maker-3d-foil-card-workflow"],
        "coverNodeId": cover_node_id,
        "nodes": nodes,
        "edges": edges,
    }

    payload = {
        "format": "maker-canvas-template",
        "version": 1,
        "template": template,
        "assets": archive_assets,
    }

    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_STORED) as zf:
        zf.writestr("template.json", json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        for media_name, blob in sorted(media_blobs.items()):
            zf.writestr(media_name, blob)

    total_bytes = out_path.stat().st_size
    print(
        json.dumps(
            {
                "ok": True,
                "mode": mode,
                "zip": str(out_path),
                "bytes": total_bytes,
                "templateId": template_id,
                "nodeCount": len(nodes),
                "edgeCount": len(edges),
                "mediaCount": len(media_blobs),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
