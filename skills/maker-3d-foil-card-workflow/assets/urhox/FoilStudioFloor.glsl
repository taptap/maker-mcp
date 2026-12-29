// UrhoX BLGL satin graphite reflective checkerboard studio floor (MIT, adapted from csdjk/GameDev-AI).
#include "varying_scenepass.def.sc"
#include "urho3d_compatibility.sh"
#ifdef COMPILEVS
    $input a_position _NORMAL _TEXCOORD0 _COLOR0 _TEXCOORD1 _ATANGENT _SKINNED _INSTANCED
    $output vWorldPos, vScreenPos, vTexCoord2
#endif
#ifdef COMPILEPS
    $input vWorldPos, vScreenPos, vTexCoord2
#endif
#include "Common/common.sh"
#include "uniforms.sh"
#include "samplers.sh"
#include "transform.sh"
#include "screen_pos.sh"

#ifdef COMPILEPS
uniform vec4 u_FloorParams;
uniform vec4 u_FloorTint; // rgb = tier floor glow tint, w = cyber floor glow strength
#define stageScale u_FloorParams.x
#define stageTileSize u_FloorParams.y
#define checkerOpacity u_FloorParams.z
#define flipReflectY u_FloorParams.w

float tileCoverage(vec2 uv)
{
    vec2 width = max(fwidth(uv), vec2(.001, .001));
    vec2 left = abs(mod(uv - .5 * width, 2.) - 1.);
    vec2 right = abs(mod(uv + .5 * width, 2.) - 1.);
    vec2 parity = clamp((left - right) / width, -1., 1.);
    return .5 + .5 * parity.x * parity.y;
}

vec3 backdropLight(vec3 ray)
{
    vec2 yaw = ray.xz / max(length(ray.xz), .001);
    float altitude = (ray.y + .055) / .29;
    float wall = exp(-altitude * altitude);
    float wide = max(0., dot(yaw, vec2(-.935, .355)));
    float edge = max(0., dot(yaw, vec2(.18, .984)));
    vec3 graphite = vec3(.0038, .0058, .011);
    vec3 wash = vec3(.010, .014, .024)
      + vec3(.054, .030, .022) * pow(wide, 4.)
      + vec3(.013, .032, .068) * pow(edge, 5.);
    return graphite + wall * wash;
}
#endif

void VS()
{
    hmat4 modelMatrix = iModelMatrix;
    hvec3 worldPos = GetWorldPos(modelMatrix);
    gl_Position = GetClipPos(worldPos);
    vWorldPos = vec4(worldPos, 1.0);
    vScreenPos = GetScreenPos(gl_Position);
    vec2 ruv = GetQuadTexCoord(gl_Position);
    vTexCoord2 = ruv * gl_Position.w;
}

void PS()
{
    vec3 stagePoint = vWorldPos.xyz;
    vec2 p = stagePoint.xz / max(stageScale, .001);
    vec2 pool = p - vec2(-.23, .08);
    vec2 along = vec2(dot(pool, vec2(.853, .522)), dot(pool, vec2(-.522, .853)));
    vec2 spread = along * vec2(.77, 1.32);
    vec2 bounce = (p - vec2(1.35, 1.4)) * vec2(.59, .7);
    vec3 graphite = vec3(.005, .007, .012)
      + vec3(.036, .038, .044) * exp(-dot(spread, spread))
      + vec3(.009, .020, .042) * exp(-dot(bounce, bounce));

    vec2 tileUV = stagePoint.xz / max(stageTileSize, .001) + vec2(.28, -.21);
    float coverage = tileCoverage(tileUV);
    vec3 viewVec = cCameraPosPS - stagePoint;
    float viewY = abs(normalize(viewVec).y);
    float distanceOnSweep = length(p);
    float visible = (1. - smoothstep(1., 3.2, distanceOnSweep))
      * smoothstep(.025, .24, viewY);
    vec3 film = graphite * mix(.62, 1.38, coverage);
    vec3 outgoingLight = mix(graphite, film, checkerOpacity * visible);

    float radius2 = dot(p, p);
    outgoingLight *= 1. - .38 * exp(-radius2 * 6.5);

    vec2 uv = vTexCoord2 / max(vScreenPos.w, 1e-4);
    if (flipReflectY > 0.5)
        uv.y = 1.0 - uv.y;
    float blur = .0032 * smoothstep(.04, 1.4, distanceOnSweep);
    vec2 dx = vec2(.85, .4) * blur;
    vec2 dy = vec2(-.4, .85) * blur;
    vec4 reflected = .25 * (
        texture2D(sDiffMap, clamp(uv + dx, 0.001, 0.999)) +
        texture2D(sDiffMap, clamp(uv - dx, 0.001, 0.999)) +
        texture2D(sDiffMap, clamp(uv + dy, 0.001, 0.999)) +
        texture2D(sDiffMap, clamp(uv - dy, 0.001, 0.999))
    );
    float grazing = 1. - viewY;
    float glaze = (.20 + .22 * grazing * grazing * grazing) * exp(-radius2 * .95);
    float peak = max(reflected.r, max(reflected.g, reflected.b));
    outgoingLight = outgoingLight * (1. - glaze * clamp(reflected.a, 0., 1.))
      + reflected.rgb * (glaze / (1. + .26 * peak));

    vec3 ray = normalize(stagePoint - cCameraPosPS);
    float curve = smoothstep(1.20, 4.8, distanceOnSweep);
    outgoingLight = mix(outgoingLight, backdropLight(ray), curve);

    if (u_FloorTint.w > 0.01) {
        vec2 poolP = stagePoint.xz * vec2(0.42, 0.72);
        float poolGlow = exp(-dot(poolP, poolP) * 1.45);
        outgoingLight = mix(outgoingLight, vec3(0.003, 0.0035, 0.005), 0.72);
        outgoingLight += u_FloorTint.rgb * u_FloorTint.rgb * poolGlow * 0.22 * u_FloorTint.w;
    }

    gl_FragColor = vec4(outgoingLight, 1.0);
}
