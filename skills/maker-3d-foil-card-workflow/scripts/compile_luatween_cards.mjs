#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skill = path.resolve(here, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const outDir = path.resolve(arg('--out-dir', path.join(process.cwd(), 'luatween-output')));
const count = Math.max(1, Number(arg('--count', '12')) || 12);
const fps = 30;
const forceJs = args.includes('--pure-js');

function resolveLuaFile(filename) {
  const candidates = [
    path.join(skill, 'assets/urhox', filename),
    path.join(here, filename),
    path.join(skill, filename),
    path.resolve(skill, '../../src/maker/console/uiMotion/runtime/lua', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Missing bundled Lua file: ${filename} (searched ${candidates.join(', ')})`);
}

const files = {
  LuaTween: resolveLuaFile('LuaTween.lua'),
  Motion: resolveLuaFile('Motion.lua'),
  CardMotionRecipes: resolveLuaFile('CardMotionRecipes.lua'),
};

async function compileWithFengari(sourceMap) {
  const mod = await import('fengari');
  const fengari = mod.default || mod;
  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;
  const state = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(state);
  const preload = Object.entries(sourceMap)
    .map(([name, body]) => 'package.preload[' + JSON.stringify(name) + ']=function()\n' + body + '\nend')
    .join('\n');
  const luaProgram = [
    "local Motion=require('Motion')",
    "local Recipes=require('CardMotionRecipes')",
    'local result={version=1,fps=' + fps + ',count=' + count + ",engine='LuaTween.lua',clips={}}",
    'local function encode(value)',
    " if type(value)=='nil' then return 'null' end",
    " if type(value)=='number' then return string.format('%.9g',value) end",
    " if type(value)=='boolean' then return value and 'true' or 'false' end",
    " if type(value)=='string' then return string.format('%q',value) end",
    ' local numeric=true; local max=0',
    " for k,_ in pairs(value) do if type(k)~='number' or k<1 or k%1~=0 then numeric=false elseif k>max then max=k end end",
    ' local parts={}',
    " if numeric then for i=1,max do parts[#parts+1]=encode(value[i]) end; return '['..table.concat(parts,',')..']' end",
    ' local keys={}; for k,_ in pairs(value) do keys[#keys+1]=k end; table.sort(keys,function(a,b)return tostring(a)<tostring(b)end)',
    " for _,k in ipairs(keys) do parts[#parts+1]=encode(tostring(k))..':'..encode(value[k]) end",
    " return '{'..table.concat(parts,',')..'}'",
    'end',
    'local function sample(name, recipe)',
    ' Motion.Validate(recipe)',
    ' local player=Motion.New(recipe)',
    ' local clip={duration=recipe.duration,fps=' + fps + ',tracks=recipe.tracks,frames={}}',
    ' local n=math.floor(recipe.duration*' + fps + '+0.5)',
    ' for i=0,n do clip.frames[#clip.frames+1]={time=i/' + fps + ',state=player:Sample(i/' + fps + ')} end',
    ' player:Destroy(); result.clips[name]=clip',
    'end',
    'local carousel=Recipes.Carousel(' +
      count +
      "); sample('fan_enter',carousel.fan_enter); sample('fan_rotate',carousel.fan_rotate); sample('flip_back',carousel.flip_back); sample('screen_burst',carousel.screen_burst)",
    'local flying=Recipes.Flying(' +
      count +
      "); sample('starburst',flying.starburst); sample('diagonal_sweep',flying.diagonal_sweep); sample('orbital_ring',flying.orbital_ring)",
    'return encode(result)',
  ].join('\n');
  const status = lauxlib.luaL_dostring(state, to_luastring(preload + '\n' + luaProgram));
  if (status !== lua.LUA_OK) {
    const message = to_jsstring(lua.lua_tostring(state, -1));
    lua.lua_close(state);
    throw new Error(message);
  }
  const raw = to_jsstring(lua.lua_tostring(state, -1));
  lua.lua_close(state);
  return JSON.parse(raw);
}

// Deterministic fallback implementing the exact CardMotionRecipes.lua + LuaTween.lua easing math
// so published/WorkBuddy installations without devDependency fengari still compile identically.
function compilePureJs() {
  const easeFns = {
    linear: (p) => p,
    inOutSine: (p) => (1 - Math.cos(p * Math.PI)) * 0.5,
    outExpo: (p) => (p === 1 ? 1 : 1 - Math.pow(2, -10 * p)),
    inOutCubic: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) * 0.5),
    outBack: (p) => {
      const s = 1.70158;
      const q = p - 1;
      return q * q * ((s + 1) * q + s) + 1;
    },
  };
  const pose = (dx, dy, scale, rotation, opacity, scaleX = 1) => ({
    dx,
    dy,
    scale,
    rotation,
    opacity,
    scaleX,
  });
  const newRecipe = (duration) => ({ version: 1, duration, nodes: [], tracks: [], interactions: [] });
  const addNode = (recipe, id, transform) =>
    recipe.nodes.push({ id, x: 0, y: 0, width: 240, height: 360, transform });
  const addTrack = (recipe, node, prop, at, duration, from, to, ease) =>
    recipe.tracks.push({ node, prop, at, duration, from, to, ease });
  const poseTracks = (recipe, id, at, duration, from, to, ease) => {
    for (const prop of ['dx', 'dy', 'scale', 'rotation', 'opacity', 'scaleX']) {
      addTrack(recipe, id, prop, at, duration, from[prop], to[prop], ease);
    }
  };
  const cardOffset = (index) => {
    const d = index - (count - 1) * 0.5;
    return [d * 112, Math.abs(d) * Math.abs(d) * 8, d * 10, 1 - Math.min(0.22, Math.abs(d) * 0.045)];
  };

  const enter = newRecipe(1.34);
  const rotate = newRecipe(2.8);
  const flip = newRecipe(0.92);
  const burst = newRecipe(1.08);
  const starburst = newRecipe(2.4);
  const sweep = newRecipe(2.8);
  const orbit = newRecipe(3.6);

  for (let i = 0; i < count; i++) {
    const id = 'card_' + i;
    const [x, y, r, s] = cardOffset(i);
    const hidden = pose(0, 86 + (i % 5) * 9, 0.62, r * 0.25 - 14, 0, 1);
    const shown = pose(x, y, s, r, 1, 1);
    const rotateTo = pose(
      x + Math.sin((i + 1) * 1.73) * 13,
      y - Math.abs(i - (count - 1) * 0.5) * 3,
      s + 0.025,
      r + Math.sin(i * 1.9) * 2.5,
      1,
      1
    );
    addNode(enter, id, hidden);
    poseTracks(enter, id, (i % 7) * 0.07, 0.72, hidden, shown, 'outBack');
    addNode(rotate, id, shown);
    poseTracks(rotate, id, 0, 2.8, shown, rotateTo, 'inOutCubic');
    const flipStart = pose(x, y, s, r, 1, 1);
    addNode(flip, id, flipStart);
    for (const prop of ['dx', 'dy', 'scale', 'rotation', 'opacity']) {
      addTrack(flip, id, prop, (i % 7) * 0.06, 0.46, flipStart[prop], flipStart[prop], 'linear');
    }
    addTrack(flip, id, 'scaleX', (i % 7) * 0.06, 0.23, 1, 0.001, 'inOutCubic');
    addTrack(flip, id, 'scaleX', (i % 7) * 0.06 + 0.23, 0.23, 0.001, -1, 'outBack');
    const burstStart = pose(x, y, s, r, 1, 1);
    const burstEnd = pose(x * 1.9, y * 1.2 - 84, s * 1.26, r + (i % 2 === 0 ? -18 : 18), 0, 1);
    addNode(burst, id, burstStart);
    poseTracks(burst, id, (i % 6) * 0.045, 0.74, burstStart, burstEnd, 'outExpo');

    const a = (i / count) * Math.PI * 2;
    const spread = 220 + (i % 5) * 22;
    const startPose = pose(0, 0, 0.42, 0, 0, 1);
    const blast = pose(
      Math.cos(a) * spread,
      Math.sin(a) * spread * 0.7,
      0.74 + (i % 4) * 0.07,
      ((i * 37) % 360) - 180,
      1,
      1
    );
    addNode(starburst, id, startPose);
    poseTracks(starburst, id, (i % 8) * 0.035, 1.1, startPose, blast, 'outExpo');
    const sweepFrom = pose(-620 - (i % 4) * 34, 350 + (i % 6) * 26, 0.52, -28, 0, 1);
    const sweepTo = pose(580 + (i % 5) * 30, -280 - (i % 4) * 22, 0.76, 24, 1, 1);
    addNode(sweep, id, sweepFrom);
    poseTracks(sweep, id, (i % 9) * 0.045, 1.36, sweepFrom, sweepTo, 'inOutCubic');
    const orbitFrom = pose(Math.cos(a) * 250, Math.sin(a) * 115, 0.56, (i * 23) % 360, 0.35, 1);
    const orbitTo = pose(
      Math.cos(a + 1.9) * 250,
      Math.sin(a + 1.9) * 115,
      0.92,
      (i * 23 + 180) % 360,
      1,
      1
    );
    addNode(orbit, id, orbitFrom);
    poseTracks(orbit, id, (i % 6) * 0.05, 2.2, orbitFrom, orbitTo, 'inOutSine');
  }

  const sample = (recipe) => {
    const frames = [];
    const n = Math.floor(recipe.duration * fps + 0.5);
    for (let i = 0; i <= n; i++) {
      const time = i / fps;
      const state = {};
      for (const node of recipe.nodes) {
        state[node.id] = { ...node.transform };
      }
      for (const tr of recipe.tracks) {
        if (time < tr.at) continue;
        const p = tr.duration <= 0 ? 1 : Math.min(1, Math.max(0, (time - tr.at) / tr.duration));
        const fn = easeFns[tr.ease] || easeFns.linear;
        state[tr.node][tr.prop] = tr.from + (tr.to - tr.from) * fn(p);
      }
      frames.push({ time, state });
    }
    return { duration: recipe.duration, fps, tracks: recipe.tracks, frames };
  };

  return {
    version: 1,
    fps,
    count,
    engine: 'LuaTween.lua',
    clips: {
      fan_enter: sample(enter),
      fan_rotate: sample(rotate),
      flip_back: sample(flip),
      screen_burst: sample(burst),
      starburst: sample(starburst),
      diagonal_sweep: sample(sweep),
      orbital_ring: sample(orbit),
    },
  };
}

const source = Object.fromEntries(
  Object.entries(files).map(([name, file]) => [name, fs.readFileSync(file, 'utf8')])
);
let compiled;
let runtime = 'fengari';
if (forceJs) {
  compiled = compilePureJs();
  runtime = 'pure-js';
} else {
  try {
    compiled = await compileWithFengari(source);
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : '';
    if (code === 'ERR_MODULE_NOT_FOUND' || String(err).includes('fengari')) {
      compiled = compilePureJs();
      runtime = 'pure-js';
    } else {
      throw err;
    }
  }
}

fs.mkdirSync(path.join(outDir, 'urhox/scripts'), { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'luatween_tracks.json'), JSON.stringify(compiled, null, 2) + '\n');
for (const [name, file] of Object.entries(files)) {
  fs.copyFileSync(file, path.join(outDir, 'urhox/scripts', name + '.lua'));
}
console.log(JSON.stringify({ ok: true, outDir, count, clips: 7, runtime }));
