// UrhoX BLGL 5-Tier Floating Outer Quality Border Shader (Scheme 1: N/R/SR/SSR/UR).
// Zero pow(x,2), zero inverted smoothstep, strict perimeter discard -> zero rectangular box artifacts.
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
uniform vec4 u_RarityParams; // x=tier(0..5), y=upgradeEnv, z=seconds, w=unused

hfloat sdRoundedBox(hvec2 p, hvec2 b, hfloat r) {
    hvec2 q = abs(p) - b + vec2(r, r);
    return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0, 0.0))) - r;
}

hfloat sdDiamond(hvec2 p, hvec2 r) {
    hvec2 q = abs(p) / max(r, vec2(0.0001, 0.0001));
    return (q.x + q.y - 1.0) * min(r.x, r.y);
}

hfloat gauss(hfloat x, hfloat w) {
    hfloat u = x / max(w, 0.0001);
    return exp(-min(u * u, 40.0));
}

hfloat invSmooth(hfloat lo, hfloat hi, hfloat x) {
    return 1.0 - smoothstep(lo, hi, x);
}
#endif

void PS()
{
    hfloat tier = u_RarityParams.x;
    if (tier < 0.5) discard;
    hfloat upEnv = u_RarityParams.y;
    hfloat t = u_RarityParams.z;

    // Aura plane is 1.24x card (card half-size in plane coords: 0.4032 x 0.6048)
    hvec2 p = (vTexCoord - 0.5) * vec2(1.0, 1.5);
    hvec2 cardHalf = vec2(0.4032, 0.6048);
    hfloat dCard = sdRoundedBox(p, cardHalf, 0.026);

    // Keep card interior 100% clean
    if (dCard < -0.003) discard;

    // Pre-check bottom crystal badge & top crown diamond bounds before hard outer discard
    hvec2 bp = p - vec2(0.0, -cardHalf.y - 0.007);
    hvec2 tp = p - vec2(0.0,  cardHalf.y + 0.008);
    hfloat sc = (tier > 4.5 ? 1.0 : 0.80) + upEnv * 0.14;
    hfloat dBadgeOuter = sdDiamond(bp, vec2(0.068, 0.040) * sc);
    hfloat dTopDiamond = sdDiamond(tp, vec2(0.036, 0.024) * sc);
    hfloat maxReach = (tier > 4.5 || upEnv > 0.05) ? 0.044 : 0.028;

    // HARD outer clip: physically impossible for any rectangular quad background/smog to appear!
    if (dCard > maxReach && dBadgeOuter > 0.004 && dTopDiamond > 0.004) discard;

    // Standard Scheme-1 5-Tier Palette matching approved mockups
    vec3 colDark    = vec3(0.44, 0.50, 0.58);
    vec3 colPrimary = vec3(0.737, 0.816, 0.878); // 1: N 白银 #BCD0E0
    vec3 colBevel   = vec3(0.92, 0.96, 1.00);
    vec3 colCore    = vec3(0.98, 0.99, 1.00);
    if (tier > 1.5 && tier < 2.5) {
        colDark    = vec3(0.04, 0.36, 0.24);
        colPrimary = vec3(0.133, 0.812, 0.565);  // 2: R 翠绿 #22CF90
        colBevel   = vec3(0.48, 0.96, 0.78);
    } else if (tier > 2.5 && tier < 3.5) {
        colDark    = vec3(0.07, 0.20, 0.52);
        colPrimary = vec3(0.204, 0.486, 1.000);  // 3: SR 钴蓝 #347CFF
        colBevel   = vec3(0.56, 0.78, 1.00);
    } else if (tier > 3.5 && tier < 4.5) {
        colDark    = vec3(0.28, 0.11, 0.50);
        colPrimary = vec3(0.647, 0.333, 0.965);  // 4: SSR 史诗紫 #A555F6
        colBevel   = vec3(0.86, 0.66, 1.00);
    } else if (tier > 4.5) {
        colDark    = vec3(0.38, 0.24, 0.10);     // Forged Dark Bronze
        colPrimary = vec3(0.675, 0.447, 0.227);  // 5: UR 金属暗金 #AC723A
        colBevel   = vec3(0.906, 0.714, 0.467);  // #E7B677 Gold Bevel
        colCore    = vec3(0.980, 0.894, 0.749);  // #FAE4BF Platinum Rim
    }

    hfloat pulse = 0.5 + 0.5 * sin(3.4 * t);
    hfloat ang = atan2(p.y, p.x);
    hfloat outerFade = invSmooth(maxReach - 0.012, maxReach, dCard);

    // 1. Crisp sculpted metallic outer rails (tight around card perimeter, no milky smog)
    hfloat railW = (tier > 4.5 ? 0.0038 : (tier > 3.5 ? 0.0038 : (tier > 2.5 ? 0.0034 : (tier > 1.5 ? 0.0030 : 0.0024)))) + upEnv * 0.0016;
    hfloat innerRail = gauss(dCard - 0.0042, railW);
    hfloat outerRail = (tier > 2.5) ? gauss(dCard - 0.0138, railW * 0.62) * (tier > 4.5 ? 0.92 : (tier > 3.5 ? 0.76 : 0.52)) : 0.0;
    hfloat grooveBand = (tier > 4.5) ? gauss(dCard - 0.0090, 0.0022) : 0.0;

    // Traveling specular sweep dashes along the primary rail
    hfloat perimPhase = fract(ang / 6.283185 - t * (0.28 + upEnv * 0.52));
    hfloat dash1 = smoothstep(0.84, 0.95, perimPhase) * invSmooth(0.96, 1.0, perimPhase);
    hfloat dash2 = smoothstep(0.34, 0.45, perimPhase) * invSmooth(0.46, 0.50, perimPhase);
    hfloat streak = (dash1 + (tier > 2.5 ? dash2 * 0.82 : 0.0)) * (innerRail + outerRail * 0.45);

    // 2. Sculpted 4 Corner Diamonds (R subtle chamfer -> SR/SSR/UR crisp bevel diamonds)
    hfloat corners = 0.0;
    hfloat cornerCore = 0.0;
    if (tier > 1.5) {
        hvec2 cp = abs(p) - vec2(cardHalf.x + 0.006, cardHalf.y + 0.005);
        hvec2 cSize = tier > 4.5 ? vec2(0.022, 0.036) : (tier > 3.5 ? vec2(0.018, 0.030) : (tier > 2.5 ? vec2(0.014, 0.024) : vec2(0.010, 0.016)));
        hfloat dC = sdDiamond(cp, cSize);
        hfloat dCi = sdDiamond(cp, cSize * 0.48);
        corners = invSmooth(-0.0015, 0.0028, dC);
        cornerCore = invSmooth(-0.0015, 0.0022, dCi);
    }

    // 3. Top center crown diamond (UR)
    hfloat topCrown = 0.0;
    hfloat topCore = 0.0;
    if (tier > 4.5) {
        topCrown = invSmooth(-0.0015, 0.0025, dTopDiamond);
        topCore  = invSmooth(-0.0015, 0.0020, sdDiamond(tp, vec2(0.017, 0.012) * sc));
    }

    // 4. Razor-sharp Jagged Electric Lightning Arc hugging outerRail (UR always + Upgrade burst)
    hfloat lightning = 0.0;
    hfloat lightCore = 0.0;
    if (tier > 4.5 || upEnv > 0.05) {
        hfloat stepT = floor(t * 14.0);
        hfloat jig = (0.0075 * sin(ang * 33.0 + stepT * 1.9)
                    + 0.0048 * cos(ang * 61.0 - t * 9.0)
                    + 0.0032 * sin(ang * 15.0 + t * 5.5)) * (tier > 4.5 ? 1.0 : upEnv * 1.1);
        hfloat dArc = abs(dCard - 0.0225 - jig);
        hfloat arcMask = outerFade * smoothstep(0.008, 0.014, dCard);
        lightCore = gauss(dArc, 0.0015) * arcMask * (tier > 4.5 ? 0.96 : upEnv);
        lightning = gauss(dArc, 0.0038) * arcMask * 0.48 * (tier > 4.5 ? 1.0 : upEnv);
    }

    // 5. Sculpted Bottom Double-Diamond Crystal Emblem (SSR & UR + Upgrade burst)
    vec3 badgeRgb = vec3(0.0, 0.0, 0.0);
    hfloat badgeA = 0.0;
    if (tier > 3.5 || upEnv > 0.05) {
        hfloat dInner = sdDiamond(bp, vec2(0.051, 0.029) * sc);
        hfloat dGem   = sdDiamond(bp, vec2(0.022 + 0.004 * pulse, 0.028 + 0.005 * pulse) * sc);
        hfloat dFlare = sdDiamond(bp, vec2(0.044 + 0.012 * upEnv, 0.0052) * sc);

        hfloat mOuter = invSmooth(-0.0015, 0.0026, dBadgeOuter);
        hfloat mInner = invSmooth(-0.0015, 0.0022, dInner);
        hfloat mGem   = invSmooth(-0.0015, 0.0022, dGem);
        hfloat mFlare = invSmooth(-0.0010, 0.0022, dFlare);

        vec3 darkInlay = tier > 4.5 ? vec3(0.11, 0.07, 0.035) : vec3(0.10, 0.05, 0.18);
        badgeRgb = mix(colBevel * 0.95, darkInlay, mInner);
        badgeRgb = mix(badgeRgb, colBevel * (1.02 + 0.14 * pulse), mGem);
        badgeRgb = mix(badgeRgb, colCore, mFlare * 0.88);
        badgeA = mOuter;
    }

    // Assemble crisp solid metal + electric highlights (zero dark smog!)
    hfloat tierGain = tier > 4.5 ? 0.98 : (tier > 3.5 ? 0.90 : (tier > 2.5 ? 0.80 : (tier > 1.5 ? 0.70 : 0.56)));
    vec3 rgb = colPrimary * (innerRail * 0.88 + outerRail * 0.95 + lightning * 0.95)
             + colBevel * (corners * 0.92 + topCrown * 0.95 + innerRail * (tier > 4.5 ? 0.34 : 0.44))
             + colCore * (streak * 0.92 + cornerCore * 0.58 + topCore * 0.72 + lightCore * 1.0);

    // Sculpted bronze inlay groove strictly between inner & outer UR rails
    if (tier > 4.5) {
        rgb = mix(rgb, colDark * 0.62, grooveBand * 0.65);
    }

    hfloat alpha = clamp((innerRail + outerRail * 0.92 + grooveBand * 0.70 + corners + topCrown + lightning * 0.78 + lightCore) * tierGain, 0.0, 1.0);
    rgb = mix(rgb, badgeRgb, badgeA);
    alpha = max(alpha, badgeA);

    if (alpha < 0.04) discard;
    // Controlled gamma->linear keeping forged dark gold rich (#AC723A/#E7B677) with zero white/cream clipping
    vec3 srgb = clamp(rgb, 0.0, 1.0);
    hfloat peakGain = (tier > 4.5) ? (0.64 + 0.44 * max(lightCore, max(topCore, badgeA * 0.6))) : (0.76 + 0.32 * lightCore);
    vec3 linearRgb = srgb * srgb * peakGain;
    gl_FragColor = vec4(linearRgb, alpha);
}
