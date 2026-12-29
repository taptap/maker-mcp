-- Shared motion recipes for the UrhoX card gallery and web preview.
-- The recipes intentionally contain only Motion.lua pose properties.  They can
-- therefore be validated and sampled by the same LuaTween runtime on both
-- sides of the Maker bridge.
local Recipes = {}

local function pose(dx, dy, scale, rotation, opacity, scaleX)
    return {
        dx = dx, dy = dy, scale = scale, rotation = rotation,
        opacity = opacity, scaleX = scaleX or 1,
    }
end

local function addNode(recipe, id, initial)
    recipe.nodes[#recipe.nodes + 1] = {
        id = id, x = 0, y = 0, width = 240, height = 360, transform = initial,
    }
end

local function addTrack(recipe, node, prop, at, duration, from, to, ease)
    recipe.tracks[#recipe.tracks + 1] = {
        node = node, prop = prop, at = at, duration = duration,
        from = from, to = to, ease = ease,
    }
end

local function poseTracks(recipe, id, startAt, duration, from, to, ease)
    local props = { "dx", "dy", "scale", "rotation", "opacity", "scaleX" }
    for _, prop in ipairs(props) do
        addTrack(recipe, id, prop, startAt, duration, from[prop], to[prop], ease)
    end
end

local function newRecipe(duration)
    return { version = 1, duration = duration, nodes = {}, tracks = {}, interactions = {} }
end

local function cardOffset(index, count)
    local center = (count - 1) * 0.5
    local d = index - center
    local x = d * 112
    local y = math.abs(d) * math.abs(d) * 8
    local rotation = d * 10
    local scale = 1 - math.min(0.22, math.abs(d) * 0.045)
    return x, y, rotation, scale
end

function Recipes.Carousel(count)
    count = math.max(1, math.floor(count or 1))
    local clips = {}
    local enter = newRecipe(1.34)
    local rotate = newRecipe(2.80)
    local flip = newRecipe(0.92)
    local burst = newRecipe(1.08)
    for i = 0, count - 1 do
        local id = "card_" .. i
        local x, y, r, s = cardOffset(i, count)
        local hidden = pose(0, 86 + (i % 5) * 9, 0.62, r * 0.25 - 14, 0, 1)
        local shown = pose(x, y, s, r, 1, 1)
        local rotateTo = pose(x + math.sin((i + 1) * 1.73) * 13, y - math.abs(i - (count - 1) * 0.5) * 3, s + 0.025, r + math.sin(i * 1.9) * 2.5, 1, 1)
        addNode(enter, id, hidden); poseTracks(enter, id, (i % 7) * 0.07, 0.72, hidden, shown, "outBack")
        addNode(rotate, id, shown); poseTracks(rotate, id, 0, 2.80, shown, rotateTo, "inOutCubic")
        local flipStart = pose(x, y, s, r, 1, 1)
        local flipMid = pose(x, y, s, r, 1, 0.001)
        local flipEnd = pose(x, y, s, r, 1, -1)
        addNode(flip, id, flipStart)
        for _, prop in ipairs({"dx", "dy", "scale", "rotation", "opacity"}) do
            addTrack(flip, id, prop, (i % 7) * 0.06, 0.46, flipStart[prop], flipStart[prop], "linear")
        end
        addTrack(flip, id, "scaleX", (i % 7) * 0.06, 0.23, 1, 0.001, "inOutCubic")
        addTrack(flip, id, "scaleX", (i % 7) * 0.06 + 0.23, 0.23, 0.001, -1, "outBack")
        addNode(burst, id, pose(x, y, s, r, 1, 1))
        local endPose = pose(x * 1.9, y * 1.2 - 84, s * 1.26, r + (i % 2 == 0 and -18 or 18), 0, 1)
        poseTracks(burst, id, (i % 6) * 0.045, 0.74, pose(x, y, s, r, 1, 1), endPose, "outExpo")
    end
    clips.fan_enter = enter
    clips.fan_rotate = rotate
    clips.flip_back = flip
    clips.screen_burst = burst
    return clips
end

function Recipes.Flying(count)
    count = math.max(1, math.floor(count or 1))
    local clips = {}
    local starburst = newRecipe(2.40)
    local sweep = newRecipe(2.80)
    local orbit = newRecipe(3.60)
    for i = 0, count - 1 do
        local id = "card_" .. i
        local a = (i / count) * math.pi * 2
        local spread = 220 + (i % 5) * 22
        local start = pose(0, 0, 0.42, 0, 0, 1)
        local blast = pose(math.cos(a) * spread, math.sin(a) * spread * 0.7, 0.74 + (i % 4) * 0.07, (i * 37) % 360 - 180, 1, 1)
        addNode(starburst, id, start); poseTracks(starburst, id, (i % 8) * 0.035, 1.10, start, blast, "outExpo")
        local sweepFrom = pose(-620 - (i % 4) * 34, 350 + (i % 6) * 26, 0.52, -28, 0, 1)
        local sweepTo = pose(580 + (i % 5) * 30, -280 - (i % 4) * 22, 0.76, 24, 1, 1)
        addNode(sweep, id, sweepFrom); poseTracks(sweep, id, (i % 9) * 0.045, 1.36, sweepFrom, sweepTo, "inOutCubic")
        local orbitFrom = pose(math.cos(a) * 250, math.sin(a) * 115, 0.56, (i * 23) % 360, 0.35, 1)
        local orbitTo = pose(math.cos(a + 1.9) * 250, math.sin(a + 1.9) * 115, 0.92, (i * 23 + 180) % 360, 1, 1)
        addNode(orbit, id, orbitFrom); poseTracks(orbit, id, (i % 6) * 0.05, 2.20, orbitFrom, orbitTo, "inOutSine")
    end
    clips.starburst = starburst
    clips.diagonal_sweep = sweep
    clips.orbital_ring = orbit
    return clips
end

return Recipes
