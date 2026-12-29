// UrhoX BLGL holographic card back shader with tangent-flow filigree runner & breathing core.
// Adapted from csdjk/GameDev-AI (MIT) for TapTap Maker 3D Foil Card workflow.
#include "varying_scenepass.def.sc"
#include "urho3d_compatibility.sh"
#ifdef COMPILEVS
    $input a_position _NORMAL _TEXCOORD0 _COLOR0 _TEXCOORD1 _ATANGENT _SKINNED _INSTANCED
    $output vTexCoord, vWorldPos
#endif
#ifdef COMPILEPS
    $input vTexCoord, vWorldPos
#endif
#include "Common/common.sh"
#include "uniforms.sh"
#include "samplers.sh"
#include "transform.sh"

void VS()
{
    hmat4 modelMatrix = iModelMatrix;
    hvec3 worldPos = GetWorldPos(modelMatrix);
    gl_Position = GetClipPos(worldPos);
    vTexCoord = vec2(iTexCoord.x, 1.0 - iTexCoord.y);
    vWorldPos = vec4(worldPos, 1.0);
}

#ifdef COMPILEPS
uniform vec4 u_FoilControl;
uniform vec4 u_FoilEye;
#define seconds cMatDiffColor.w
#define depth u_FoilControl.x
#define foil u_FoilControl.y
#define sparkle u_FoilControl.z
#define outline u_FoilControl.w
#define bloom u_FoilEye.z
#define art sDiffMap
#define finishMap sNormalMap

vec2 imageUV(vec2 xy) { return vec2(xy.x, 1.0 - xy.y); }

vec3 slash(vec3 ink, vec2 layers, vec2 st, vec2 foil_view) {
    vec2 uv = st - foil_view * vec2(.092, .06133) * depth;
    vec2 margin = min(st, 1. - st) * vec2(1., 1.5);
    vec2 sourceMargin = min(uv, 1. - uv) * vec2(1., 1.5);
    float pigment = texture2DBias(finishMap, imageUV(uv), -.35).r
                  * smoothstep(.005, .015, min(sourceMargin.x, sourceMargin.y));
    float exposed = smoothstep(.014, .022, min(margin.x, margin.y))
                  * (1. - min(1., layers.g * (255. / 128.)));
    ink += vec3(.14, .62, .85) * ((pigment - layers.r) * exposed * .45);

    vec2 p = (uv - .5) * vec2(1., 1.5);
    float along = dot(p, vec2(.64, .77));
    float across = dot(p, vec2(-.77, .64));
    float angle = dot(foil_view, vec2(1.36, -.91));
    float sweep = along + .23 * across + angle;
    float groove = 198. * across + 6. * along * along;
    float etch = cos(6.283185 * groove) * (1. - smoothstep(.27, .55, fwidth(groove)));
    float band = sin(3.9 * sweep - .4);
    float flash = exp2(-19. * band * band);
    vec3 spectrum = .5 + .5 * cos(6.283185 * (1.63 * sweep + .37 * across + .39 * angle
                                            + vec3(0., .68, .34)));
    float tilt = smoothstep(.025, .43, length(foil_view));
    float energy = foil * exposed * min(1., 2.65 * pigment) * (.075 + .925 * tilt);
    vec3 foilColor = mix(vec3(.20, .82, 1.0), spectrum, .58 + .32 * flash);
    return ink + (1. - ink) * foilColor * energy * (.15 + .075 * etch + .52 * flash);
}
#endif

void PS()
{
    vec2 st = vTexCoord;
    vec2 foil_view = cMatDiffColor.xy;
    vec2 wave = vec2(cos(seconds * 2.1), sin(seconds * 2.1));
    float pulse = .62 + .38 * sin(1.72 * seconds);
    vec3 ink = texture2DBias(art, imageUV(st), -.35).rgb;
    vec4 layers = texture2DBias(finishMap, imageUV(st), -.35);
    float gilt = smoothstep(.04, .19, ink.g - ink.b) * smoothstep(.14, .54, ink.r)
               * smoothstep(.025, .14, ink.r - ink.g);
    ink = clamp(slash(ink, layers.rg, st, foil_view), 0., 1.);

    vec2 path = (layers.ba * 255. - 128.) / 127.;
    float weight = length(path);
    vec2 direction = path / max(.001, weight);
    float head = max(0., dot(direction, wave));
    float tail = max(0., dot(direction, vec2(.94 * wave.x + .342 * wave.y, -.342 * wave.x + .94 * wave.y)));
    float runner = 2.35 * pow(head, 42.) + .67 * pow(tail, 6.);
    float bone = min(1., layers.g * (255. / 128.));
    float goldCore = smoothstep(.24, .9, weight) * bone * smoothstep(.015, .22, ink.r);
    float leaf = 1. - exp2(-outline * goldCore * (.28 + .84 * runner));
    ink = mix(ink, vec3(1., .68, .22), .65 * leaf);

    float glint = pow(.5 + .5 * cos(dot(st, vec2(7., -10.)) + dot(foil_view, vec2(11., 8.))), 13.);
    vec3 emission = vec3(1., .64, .18) * foil * sparkle * (.045 + .51 * glint) * gilt;
    emission += outline * runner * (vec3(1., .64, .16) * goldCore * (.67 + .57 * gilt)
              + vec3(1., .42, .08) * bloom * .42 * weight * (.20 + .8 * bone));

    float eye = max(0., (layers.g * 255. - 128.) / 127.);
    float haze = max(0., (texture2DBias(finishMap, imageUV(st), 2.6).g * 255. - 128.) / 127.);
    emission += pulse * (vec3(.45, 1.35, 1.55) * eye + vec3(.22, .75, .95) * haze * bloom);

    vec3 linearInk = ink * (.068 + .30 * ink) / (1.15 - ink);
    vec3 grain = max(vec3(0., 0., 0.), ink - .006);
    linearInk += .003 + .30 * grain / (1. + 118. * grain * grain);
    gl_FragColor = vec4(linearInk * .86 + emission * .82, 1.);
}
