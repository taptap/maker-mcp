#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fengari from 'fengari';
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;
const here = path.dirname(fileURLToPath(import.meta.url));
const skill = path.resolve(here, '..');
const luaDir = path.resolve(process.cwd(), 'src/maker/console/uiMotion/runtime/lua');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const outDir = path.resolve(arg('--out-dir', path.join(process.cwd(), 'luatween-output')));
const count = Math.max(1, Number(arg('--count', '12')) || 12);
const fps = 30;
const files = { LuaTween: path.join(luaDir, 'LuaTween.lua'), Motion: path.join(luaDir, 'Motion.lua'), CardMotionRecipes: path.join(skill, 'assets/urhox/CardMotionRecipes.lua') };
const source = Object.fromEntries(Object.entries(files).map(([name, file]) => [name, fs.readFileSync(file, 'utf8')]));
const state = lauxlib.luaL_newstate(); lualib.luaL_openlibs(state);
const preload = Object.entries(source).map(([name, body]) => 'package.preload[' + JSON.stringify(name) + ']=function()\n' + body + '\nend').join('\n');
const luaProgram = [
  "local Motion=require('Motion')",
  "local Recipes=require('CardMotionRecipes')",
  "local result={version=1,fps=" + fps + ",count=" + count + ",engine='LuaTween.lua',clips={}}",
  "local function encode(value)",
  " if type(value)=='nil' then return 'null' end",
  " if type(value)=='number' then return string.format('%.9g',value) end",
  " if type(value)=='boolean' then return value and 'true' or 'false' end",
  " if type(value)=='string' then return string.format('%q',value) end",
  " local numeric=true; local max=0",
  " for k,_ in pairs(value) do if type(k)~='number' or k<1 or k%1~=0 then numeric=false elseif k>max then max=k end end",
  " local parts={}",
  " if numeric then for i=1,max do parts[#parts+1]=encode(value[i]) end; return '['..table.concat(parts,',')..']' end",
  " local keys={}; for k,_ in pairs(value) do keys[#keys+1]=k end; table.sort(keys,function(a,b)return tostring(a)<tostring(b)end)",
  " for _,k in ipairs(keys) do parts[#parts+1]=encode(tostring(k))..':'..encode(value[k]) end",
  " return '{'..table.concat(parts,',')..'}'",
  "end",
  "local function sample(name, recipe)",
  " Motion.Validate(recipe)",
  " local player=Motion.New(recipe)",
  " local clip={duration=recipe.duration,fps=" + fps + ",tracks=recipe.tracks,frames={}}",
  " local n=math.floor(recipe.duration*" + fps + "+0.5)",
  " for i=0,n do clip.frames[#clip.frames+1]={time=i/" + fps + ",state=player:Sample(i/" + fps + ")} end",
  " player:Destroy(); result.clips[name]=clip",
  "end",
  "local carousel=Recipes.Carousel(" + count + "); sample('fan_enter',carousel.fan_enter); sample('fan_rotate',carousel.fan_rotate); sample('flip_back',carousel.flip_back); sample('screen_burst',carousel.screen_burst)",
  "local flying=Recipes.Flying(" + count + "); sample('starburst',flying.starburst); sample('diagonal_sweep',flying.diagonal_sweep); sample('orbital_ring',flying.orbital_ring)",
  "return encode(result)"
].join('\n');
const status = lauxlib.luaL_dostring(state, to_luastring(preload + '\n' + luaProgram));
if (status !== lua.LUA_OK) { const message = to_jsstring(lua.lua_tostring(state, -1)); lua.lua_close(state); throw new Error(message); }
const json = to_jsstring(lua.lua_tostring(state, -1)); lua.lua_close(state);
fs.mkdirSync(path.join(outDir, 'urhox/scripts'), { recursive: true }); fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'luatween_tracks.json'), JSON.stringify(JSON.parse(json), null, 2) + '\n');
for (const [name, file] of Object.entries(files)) fs.copyFileSync(file, path.join(outDir, 'urhox/scripts', name + '.lua'));
console.log(JSON.stringify({ ok: true, outDir, count, clips: 7 }));
