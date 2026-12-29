// UrhoX BLGL metallic brushed brass card edge shader (MIT, adapted from csdjk/GameDev-AI).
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
    vTexCoord = iTexCoord;
    vWorldPos = vec4(worldPos, 1.0);
}

#ifdef COMPILEPS
uniform vec4 u_RarityParams; // x=tier(0..5), y=isCyber(0|1)

vec3 edgeTierTint(float tier) {
    if (tier < 1.5) return vec3(0.737, 0.816, 0.878);
    if (tier < 2.5) return vec3(0.133, 0.812, 0.565);
    if (tier < 3.5) return vec3(0.204, 0.486, 1.000);
    if (tier < 4.5) return vec3(0.647, 0.333, 0.965);
    return vec3(0.906, 0.714, 0.467);
}
#endif

void PS()
{
    vec3 localEye = normalize(cCameraPosPS - vWorldPos.xyz);
    float stripe = .5 + .5 * cos(25.133 * vTexCoord.x);
    float polish = pow(.5 + .5 * cos(vTexCoord.y * 7. + localEye.x * 12.), 6.);
    if (u_RarityParams.y > 0.5) {
        vec3 ti = mix(vec3(.04, .045, .055), vec3(.86, .90, .96), .38 * stripe + .62 * polish);
        float seam = exp(-abs(vTexCoord.y - 0.5) * 18.0);
        vec3 col = ti + edgeTierTint(max(1.0, u_RarityParams.x)) * seam * 0.65;
        gl_FragColor = vec4(col * col, 1.0);
        return;
    }
    vec3 brass = mix(vec3(.33, .12, .025), vec3(1., .76, .35), .4 * stripe + .6 * polish);
    gl_FragColor = vec4(brass * brass, 1.0);
}
