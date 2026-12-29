// UrhoX BLGL studio skybox backdrop gradient (MIT, adapted from csdjk/GameDev-AI).
#include "varying_skybox.def.sc"
#include "urho3d_compatibility.sh"
#ifdef COMPILEVS
    $input a_position _INSTANCED
    $output vTexCoord
#endif
#ifdef COMPILEPS
    $input vTexCoord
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
    gl_Position.z = gl_Position.w * cFarClipDepth;
    vTexCoord = iPos.xyz;
}

void PS()
{
    vec3 ray = normalize(vTexCoord);
    vec2 yaw = ray.xz / max(length(ray.xz), .001);
    float altitude = (ray.y + .055) / .29;
    float wall = exp(-altitude * altitude);
    float wide = max(0., dot(yaw, vec2(-.935, .355)));
    float edge = max(0., dot(yaw, vec2(.18, .984)));
    vec3 graphite = vec3(.0038, .0058, .011);
    vec3 wash = vec3(.010, .014, .024)
      + vec3(.054, .030, .022) * pow(wide, 4.)
      + vec3(.013, .032, .068) * pow(edge, 5.);
    gl_FragColor = vec4(graphite + wall * wash, 1.0);
}
