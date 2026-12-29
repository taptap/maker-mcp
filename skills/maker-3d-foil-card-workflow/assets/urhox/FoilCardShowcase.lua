-- TapTap Maker 3D Parallax Foil Card + Scheme-1 5-Tier Rarity Showcase (UrhoX Native Reference).
-- Keys: 1=N白银 2=R翠绿 3=SR钴蓝 4=SSR史诗紫 5=UR金属暗金 0=无框 | Space=升阶 | G=单卡/五档同屏 | F=正面 | B=卡背
-- Uses per-plate TU_DIFFUSE..TU_EMISSIVE (slots 0..3) to avoid UrhoX slot-6 ENVCUBE collisions.
local scene, rootNode, camNode, mainCam, reflectCam, reflectTex, rttViewport, floorMat
local cardRigs = {}
local yaw, pitch, dist, seconds = -14, 9, 5.5, 0
local lastX, lastY
local floorY = -1.62
local leanDeg = 6
local control = Vector4({{DEPTH_SCALE}}, {{FOIL_INTENSITY}}, 1.28, 1.45)
local bloomStrength = 1.45
local ASSET_PREFIX = 'Foil/'
local IS_CYBER = {{IS_CYBER}}
local currentTier = {{DEFAULT_RARITY_NUM}}
local showFiveTiers = false
local upgradeClock = -1.0
local autoMode = 'none' -- 'turntable' | 'spin' | 'cycle'

local TIER_COLORS = {
    [0] = Vector3(0.74, 0.82, 0.88),
    [1] = Vector3(0.737, 0.816, 0.878), -- N 白银 #BCD0E0
    [2] = Vector3(0.133, 0.812, 0.565), -- R 翠绿 #22CF90
    [3] = Vector3(0.204, 0.486, 1.000), -- SR 钴蓝 #347CFF
    [4] = Vector3(0.647, 0.333, 0.965), -- SSR 史诗紫 #A555F6
    [5] = Vector3(0.860, 0.650, 0.360), -- UR 金属暗金 #AC723A/#E7B677
}
local TIER_NAMES = { [0] = '无框', [1] = 'N 白银', [2] = 'R 翠绿', [3] = 'SR 钴蓝', [4] = 'SSR 史诗紫', [5] = 'UR 金属暗金' }

local function texture(m, unit, name)
    m:SetTexture(unit, cache:GetResource('Texture2D', ASSET_PREFIX .. name .. '.png'))
end

local function createCardRig(parent, xOffset, tierOverride)
    local rig = { node = parent:CreateChild('CardRig'), plates = {}, edgeMat = nil, auraMat = nil, tierOverride = tierOverride }
    rig.node.position = Vector3(xOffset, 0, 0)
    rig.node.rotation = Quaternion(leanDeg, Vector3(1, 0, 0))

    -- 1. Sculpted CNC / Brass Side Edge
    local edgeNode = rig.node:CreateChild('CardEdge')
    edgeNode.scale = Vector3(2.0, 3.0, 0.026)
    local edgeModel = edgeNode:CreateComponent('StaticModel')
    edgeModel:SetModel(cache:GetResource('Model', 'Models/Box.mdl'))
    edgeModel.viewMask = 1
    local em = Material:new()
    em:SetTechnique(0, cache:GetResource('Technique', ASSET_PREFIX .. 'edge.xml'))
    em:SetShaderParameter('RarityParams', Variant(Vector4(tierOverride or currentTier, IS_CYBER and 1.0 or 0.0, 0, 0)))
    edgeModel.material = em
    rig.edgeMat = em

    -- 2. Front & Back Plates
    local plateNames = IS_CYBER and { 'cyber_front', 'back' } or { 'sky', 'figure', 'blade', 'frame', 'chips', 'back' }
    for i, name in ipairs(plateNames) do
        local back = (name == 'back')
        local node = rig.node:CreateChild(name)
        node.position = Vector3(0, 0, back and 0.0135 or (-0.0135 - i * 0.0003))
        node.scale = Vector3(2, 1, 3)
        node.rotation = Quaternion(back and 180 or 0, Vector3(0, 1, 0)) * Quaternion(-90, Vector3(1, 0, 0))
        local model = node:CreateComponent('StaticModel')
        model:SetModel(cache:GetResource('Model', 'Models/Plane.mdl'))
        model.viewMask = 1
        local m = Material:new()
        m:SetTechnique(0, cache:GetResource('Technique', ASSET_PREFIX .. name .. '.xml'))
        if name == 'cyber_front' then
            texture(m, TU_DIFFUSE, 'print')
            texture(m, TU_NORMAL, 'mask')
            texture(m, TU_SPECULAR, 'background')
            texture(m, TU_EMISSIVE, 'laser_plate')
            m:SetShaderParameter('RarityParams', Variant(Vector4(tierOverride or currentTier, 0, tierOverride or currentTier, 0.72)))
        else
            local diffName = back and 'reverse'
                or (name == 'sky' and 'background'
                or (name == 'figure' and 'repair' or 'print'))
            texture(m, TU_DIFFUSE, diffName)
            texture(m, TU_NORMAL, back and 'finish' or 'mask')
            if not back then
                texture(m, TU_SPECULAR, 'light')
                texture(m, TU_EMISSIVE, 'phase')
            end
        end
        m.cullMode = CULL_CCW
        m:SetShaderParameter('FoilControl', Variant(control))
        model.material = m
        rig.plates[#rig.plates + 1] = { model = model, m = m, back = back, cyber = (name == 'cyber_front') }
    end

    -- 3. Floating 5-Tier Outer Quality Border Plane (1.24x outside card perimeter, zero card heart contamination)
    local auraNode = rig.node:CreateChild('QualityAura')
    auraNode.position = Vector3(0, 0, -0.0165)
    auraNode.scale = Vector3(2.48, 1, 3.72)
    auraNode.rotation = Quaternion(-90, Vector3(1, 0, 0))
    local auraModel = auraNode:CreateComponent('StaticModel')
    auraModel:SetModel(cache:GetResource('Model', 'Models/Plane.mdl'))
    auraModel.viewMask = 1
    local am = Material:new()
    am:SetTechnique(0, cache:GetResource('Technique', ASSET_PREFIX .. 'aura.xml'))
    am.cullMode = CULL_CCW
    am:SetShaderParameter('RarityParams', Variant(Vector4(tierOverride or currentTier, 0, 0, 0)))
    auraModel.material = am
    rig.auraModel = auraModel
    rig.auraMat = am

    return rig
end

local function rebuildCards()
    for _, rig in ipairs(cardRigs) do
        rig.node:Remove()
    end
    cardRigs = {}
    if showFiveTiers then
        -- 5-Tier Scheme-1 side-by-side gallery row: N(1) R(2) SR(3) SSR(4) UR(5)
        local spacing = 2.48
        for t = 1, 5 do
            cardRigs[#cardRigs + 1] = createCardRig(rootNode, (t - 3) * spacing, t)
        end
        yaw, pitch, dist = 0, 6.5, 11.8
    else
        cardRigs[#cardRigs + 1] = createCardRig(rootNode, 0, nil)
        yaw, pitch, dist = -14, 9, 5.5
    end
end

local function updateTitle()
    local modeTag = showFiveTiers and '5档同屏(N/R/SR/SSR/UR)' or (TIER_NAMES[currentTier] or 'UR 金属暗金')
    graphics.windowTitle = '{{CARD_TITLE}} [' .. modeTag .. '] | 1-5:换品阶 · Space:升阶 · G:五档同屏 · F/B:正背'
end

local function createStudio()
    local skyNode = scene:CreateChild('StudioSky')
    local sky = skyNode:CreateComponent('Skybox')
    sky:SetModel(cache:GetResource('Model', 'Models/Box.mdl'))
    sky.viewMask = 2
    local skyMat = Material:new()
    skyMat:SetTechnique(0, cache:GetResource('Technique', ASSET_PREFIX .. 'studio_sky.xml'))
    skyMat.cullMode = CULL_NONE
    sky.material = skyMat

    local rw = math.max(256, math.floor(graphics.width * 0.75))
    local rh = math.max(256, math.floor(graphics.height * 0.75))
    reflectTex = Texture2D:new()
    reflectTex:SetNumLevels(1)
    local ok = reflectTex:SetSize(rw, rh, Graphics:GetRGBAFloat16Format(), TEXTURE_RENDERTARGET)
    if not ok then
        reflectTex:SetSize(rw, rh, Graphics:GetRGBAFormat(), TEXTURE_RENDERTARGET)
    end
    reflectTex.filterMode = FILTER_BILINEAR
    reflectTex:SetAddressMode(COORD_U, ADDRESS_CLAMP)
    reflectTex:SetAddressMode(COORD_V, ADDRESS_CLAMP)

    local reflectNode = camNode:CreateChild('ReflectCamera')
    reflectCam = reflectNode:CreateComponent('Camera')
    reflectCam.fov = mainCam.fov
    reflectCam.nearClip = mainCam.nearClip
    reflectCam.farClip = mainCam.farClip
    reflectCam.autoAspectRatio = false
    reflectCam.aspectRatio = graphics.width / math.max(1, graphics.height)
    reflectCam.viewMask = 1
    reflectCam.useReflection = true
    reflectCam.reflectionPlane = Plane(Vector3(0, 1, 0), Vector3(0, floorY, 0))
    reflectCam.useClipping = false

    local surface = reflectTex.renderSurface
    rttViewport = Viewport:new(scene, reflectCam)
    rttViewport:SetRenderPath(cache:GetResource('XMLFile', ASSET_PREFIX .. 'reflect_path.xml'))
    surface:SetViewport(0, rttViewport)
    surface:SetUpdateMode(SURFACE_UPDATEALWAYS)

    local floorNode = scene:CreateChild('StudioFloor')
    floorNode.position = Vector3(0, floorY, 0)
    floorNode.scale = Vector3(80, 1, 80)
    local floor = floorNode:CreateComponent('StaticModel')
    floor:SetModel(cache:GetResource('Model', 'Models/Plane.mdl'))
    floor.viewMask = 2
    floorMat = Material:new()
    floorMat:SetTechnique(0, cache:GetResource('Technique', ASSET_PREFIX .. 'studio_floor.xml'))
    floorMat:SetTexture(TU_DIFFUSE, reflectTex)
    floorMat:SetShaderParameter('FloorParams', Variant(Vector4(3.2, 0.36, 0.32, 0.0)))
    local tc = TIER_COLORS[currentTier] or TIER_COLORS[5]
    floorMat:SetShaderParameter('FloorTint', Variant(Vector4(tc.x, tc.y, tc.z, IS_CYBER and 1.0 or 0.0)))
    floor.material = floorMat
end

local function updatePose()
    local upEnv = 0.0
    if upgradeClock >= 0.0 then
        upEnv = math.sin(math.min(1.0, upgradeClock) * math.pi)
    end
    local yr = math.rad(yaw)
    local pr = math.rad(pitch)
    local curDist = dist - upEnv * 0.28
    local cx = math.sin(yr) * math.cos(pr) * curDist
    local cy = math.sin(pr) * curDist
    local cz = -math.cos(yr) * math.cos(pr) * curDist
    camNode.position = Vector3(cx, cy, cz)
    camNode:LookAt(Vector3(0, showFiveTiers and -0.08 or -0.05, 0))

    if floorMat then
        local tc = showFiveTiers and Vector3(0.42, 0.46, 0.56) or (TIER_COLORS[currentTier] or TIER_COLORS[5])
        floorMat:SetShaderParameter('FloorTint', Variant(Vector4(tc.x, tc.y, tc.z, IS_CYBER and (showFiveTiers and 0.45 or 1.0) or 0.0)))
    end

    for _, rig in ipairs(cardRigs) do
        local tier = rig.tierOverride or currentTier
        local localCam = rig.node:WorldToLocal(camNode.worldPosition)
        local len = math.max(1e-4, localCam:Length())
        local x, y, z = localCam.x / len, localCam.y / len, -localCam.z / len
        local l = math.sqrt(x * x + y * y)
        local g = math.acos(math.min(1, math.abs(z))) - math.rad(24)
        local slope = math.tan(math.rad(24))
        local extra = g * (1 + slope * slope)
        local lens = (g > 0) and ((slope + extra / (1 + 2 * extra)) / math.max(1e-5, l))
            or (1 / math.max(1e-4, math.abs(z)))
        local czp = (g > 0) and (l / (slope + extra)) or math.abs(z)
        local d = 6.5 / math.sqrt(l * l + czp * czp)

        local viewingBack = (z < 0)
        rig.edgeMat:SetShaderParameter('RarityParams', Variant(Vector4(tier, IS_CYBER and 1.0 or 0.0, 0, 0)))
        rig.auraModel.enabled = (not viewingBack) and (tier > 0)
        if rig.auraModel.enabled then
            rig.auraMat:SetShaderParameter('RarityParams', Variant(Vector4(tier, upEnv, seconds, 0)))
        end
        for _, p in ipairs(rig.plates) do
            p.model.enabled = (p.back == viewingBack)
            if p.model.enabled then
                local eye = p.back and Vector4(-x, y, -z, seconds) or Vector4(x * d, y * d, czp * d, seconds)
                p.m:SetShaderParameter('MatDiffColor', Variant(eye))
                p.m:SetShaderParameter('FoilEye', Variant(Vector4(x * lens, y * lens, bloomStrength, 0)))
                if p.cyber then
                    p.m:SetShaderParameter('RarityParams', Variant(Vector4(tier, upEnv, tier, 0.72)))
                end
            end
        end
    end
end

function Start()
    input.mouseMode = MM_ABSOLUTE
    input.mouseVisible = true

    local startBack = false
    if cache:Exists(ASSET_PREFIX .. 'showcase_mode.txt') then
        local f = cache:GetFile(ASSET_PREFIX .. 'showcase_mode.txt')
        if f then
            local content = f:ReadString()
            if content:find('5tiers') then showFiveTiers = true end
            if content:find('back=1') then startBack = true end
            if content:find('turntable=1') then autoMode = 'turntable' end
            if content:find('spin=1') then autoMode = 'spin' end
            if content:find('cycle=1') then autoMode = 'cycle' end
            local tNum = tonumber(content:match('tier=(%d+)'))
            if tNum and tNum >= 0 and tNum <= 5 then currentTier = tNum end
        end
    end

    scene = Scene:new()
    scene:CreateComponent('Octree')

    camNode = scene:CreateChild('Camera')
    mainCam = camNode:CreateComponent('Camera')
    mainCam.fov = 36
    mainCam.nearClip = 0.1
    mainCam.farClip = 180
    mainCam.viewMask = 3
    local mainViewport = Viewport:new(scene, mainCam)
    local rp = mainViewport.renderPath:Clone()
    rp:SetShaderParameter('BloomHDRThreshold', Variant(1.25))
    rp:SetShaderParameter('BloomHDRMix', Variant(Vector2(1.0, 0.06)))
    mainViewport:SetRenderPath(rp)
    renderer:SetViewport(0, mainViewport)

    rootNode = scene:CreateChild('CardRoot')
    rebuildCards()
    createStudio()

    if startBack then
        yaw, pitch = 166, 9
    end
    updateTitle()
    updatePose()
    SubscribeToEvent('Update', 'Tick')
end

function Tick(_, data)
    local dt = data['TimeStep']:GetFloat()
    seconds = seconds + dt
    if upgradeClock >= 0.0 then
        upgradeClock = upgradeClock + dt * 1.15
        if upgradeClock >= 1.0 then
            upgradeClock = -1.0
        end
    end

    if autoMode == 'turntable' then
        if showFiveTiers then
            yaw = 11.0 * math.sin(seconds * 1.45)
            pitch = 6.5 + 2.8 * math.sin(seconds * 2.90)
        else
            yaw = 24.0 * math.sin(seconds * 1.65)
            pitch = 8.5 + 5.5 * math.sin(seconds * 3.30)
        end
    elseif autoMode == 'spin' then
        yaw = -20.0 + seconds * 96.0
        pitch = 8.5 + 3.5 * math.sin(seconds * 2.0)
    elseif autoMode == 'cycle' then
        local step = math.floor(seconds / 0.78) % 5 + 1
        if step ~= currentTier then
            currentTier = step
            upgradeClock = -1.0
            updateTitle()
        end
        yaw = 16.0 * math.sin(seconds * 1.5)
        pitch = 8.5 + 3.5 * math.sin(seconds * 3.0)
    end

    if input:GetKeyPress(KEY_0) then currentTier = 0; upgradeClock = -1; updateTitle()
    elseif input:GetKeyPress(KEY_1) then currentTier = 1; upgradeClock = 0.01; updateTitle()
    elseif input:GetKeyPress(KEY_2) then currentTier = 2; upgradeClock = 0.01; updateTitle()
    elseif input:GetKeyPress(KEY_3) then currentTier = 3; upgradeClock = 0.01; updateTitle()
    elseif input:GetKeyPress(KEY_4) then currentTier = 4; upgradeClock = 0.01; updateTitle()
    elseif input:GetKeyPress(KEY_5) then currentTier = 5; upgradeClock = 0.01; updateTitle()
    elseif input:GetKeyPress(KEY_SPACE) then
        currentTier = (currentTier >= 5) and 1 or (currentTier + 1)
        upgradeClock = 0.01
        updateTitle()
    elseif input:GetKeyPress(KEY_G) then
        showFiveTiers = not showFiveTiers
        rebuildCards()
        updateTitle()
    elseif input:GetKeyPress(KEY_F) then
        yaw, pitch, dist = showFiveTiers and 0 or -14, showFiveTiers and 6.5 or 9, showFiveTiers and 11.8 or 5.5
    elseif input:GetKeyPress(KEY_B) then
        yaw, pitch, dist = 166, 9, showFiveTiers and 11.8 or 5.5
    end

    local wheel = input.mouseMoveWheel
    if wheel ~= 0 then
        dist = math.max(3.2, math.min(18.0, dist - wheel * 0.55))
    end

    if input:GetMouseButtonDown(MOUSEB_LEFT) then
        local pos = input.mousePosition
        if lastX then
            yaw = yaw - (pos.x - lastX) * 320 / math.max(1, graphics.width)
            pitch = math.max(-2, math.min(58, pitch + (pos.y - lastY) * 160 / math.max(1, graphics.height)))
        end
        lastX, lastY = pos.x, pos.y
    else
        lastX, lastY = nil, nil
    end

    updatePose()
end

function Stop()
    UnsubscribeFromAllEvents()
    cardRigs = {}
    reflectTex = nil
    reflectCam = nil
    mainCam = nil
    camNode = nil
    rootNode = nil
    floorMat = nil
end
