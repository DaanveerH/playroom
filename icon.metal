#include <metal_stdlib>
using namespace metal;

struct Params {
    float3 camPos;
    float focal;
    float3 target;
    float spp;
    float exposure;
    float seed;
    float flags;
    float pad0;
    float pad1;
};

// ----------------------------------------------------------------------------
// RNG
// ----------------------------------------------------------------------------
struct RNG { uint state; };

static inline float rnd(thread RNG &r) {
    r.state = r.state * 747796405u + 2891336453u;
    uint w = ((r.state >> ((r.state >> 28u) + 4u)) ^ r.state) * 277803737u;
    w = (w >> 22u) ^ w;
    return float(w & 0x00FFFFFFu) / 16777216.0;
}
static inline float3 rngUnit(thread RNG &r) {
    float z = rnd(r) * 2.0 - 1.0;
    float a = rnd(r) * 6.28318530718;
    float s = sqrt(max(0.0, 1.0 - z * z));
    return float3(s * cos(a), s * sin(a), z);
}
static inline float hash11(float x) { return fract(sin(x * 127.1 + 311.7) * 43758.5453123); }
static inline float hash21(float2 p) { return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453123); }

// ----------------------------------------------------------------------------
// SDF primitives
// ----------------------------------------------------------------------------
static inline float sdRoundBox2D(float2 p, float2 b, float r) {
    float2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
static inline float sdRoundBox(float3 p, float3 b, float r) {
    float3 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
// rounded rectangle in xy extruded in z with edge rounding
static inline float sdExtrude(float2 xy, float2 halfXY, float rCorner, float z, float zc, float halfZ, float rEdge) {
    float rc = max(rCorner - rEdge, 0.001);
    float d2 = sdRoundBox2D(xy, halfXY - rEdge, rc);
    float dz = abs(z - zc) - (halfZ - rEdge);
    float2 w = float2(d2, dz);
    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - rEdge;
}
static inline float sdCylZ(float3 p, float r, float zc, float halfZ, float re) {
    float d2 = length(p.xy) - (r - re);
    float dz = abs(p.z - zc) - (halfZ - re);
    float2 w = float2(d2, dz);
    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - re;
}
static inline float sdHex2D(float2 p, float r) {
    const float3 k = float3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= float2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
static inline float sdSeg2D(float2 p, float2 a, float2 b) {
    float2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
}
static inline float2 opU(float2 a, float2 b) { return a.x < b.x ? a : b; }

// ----------------------------------------------------------------------------
// Layout constants
// ----------------------------------------------------------------------------
constant float2 WC = float2(-0.27, 0.20);        // jog wheel centre
constant float2 PAD0 = float2(-0.58, -0.60);
constant float2 PAD1 = float2(-0.17, -0.60);
constant float FADER_X = 0.62;

// chips: cx, cy, hx, hy
constant float4 CHIPS[4] = {
    float4(0.16, -0.68, 0.120, 0.100),
    float4(0.46,  0.76, 0.085, 0.070),
    float4(0.40, -0.70, 0.062, 0.058),
    float4(0.47,  0.50, 0.075, 0.060)
};
// capacitors: cx, cy, r, h
constant float4 CAPS[3] = {
    float4(0.61, 0.86, 0.058, 0.095),
    float4(0.74, 0.84, 0.052, 0.085),
    float4(0.02, -0.845, 0.055, 0.085)
};
// screws: cx, cy, r, h
constant float4 SCREWS[4] = {
    float4(-0.825,  0.825, 0.052, 0.036),
    float4(-0.825, -0.825, 0.052, 0.036),
    float4( 0.825, -0.825, 0.052, 0.036),
    float4( 0.130,  0.865, 0.048, 0.034)
};
// smd: x, y, hx, hy, kind in sign
constant float4 SMDS[18] = {
    float4(0.070, -0.545, 0.018, 0.010), float4(0.108, -0.545, 0.018,-0.010),
    float4(0.146, -0.545, 0.018, 0.010), float4(0.184, -0.545, 0.018,-0.010),
    float4(0.330,  0.255, 0.014,-0.022), float4(0.330,  0.210, 0.014, 0.022),
    float4(0.430, -0.185, 0.022, 0.014), float4(0.430, -0.225, 0.022,-0.014),
    float4(0.585,  0.640, 0.020, 0.012), float4(0.630,  0.640, 0.020,-0.012),
    float4(0.675,  0.640, 0.020, 0.012), float4(-0.880, -0.300, 0.012,-0.020),
    float4(-0.880, -0.345, 0.012, 0.020), float4(0.300, -0.860, 0.016,-0.010),
    float4(0.340, -0.820, 0.010, 0.016), float4(0.240, -0.800, 0.018,-0.010),
    float4(0.095,  0.860, 0.020, 0.010), float4(0.135,  0.860, 0.020,-0.010)
};
// pcb traces: x1,y1,x2,y2
constant float4 TRACES[34] = {
    float4(0.280,-0.620, 0.380,-0.520), float4(0.380,-0.520, 0.380,-0.410),
    float4(0.280,-0.680, 0.460,-0.680), float4(0.460,-0.680, 0.490,-0.715),
    float4(0.040,-0.680,-0.040,-0.600), float4(-0.040,-0.600,-0.040,-0.480),
    float4(0.160,-0.580, 0.160,-0.505), float4(0.160,-0.505, 0.060,-0.420),
    float4(0.160,-0.780, 0.160,-0.850), float4(0.160,-0.850, 0.270,-0.850),
    float4(0.260,-0.760, 0.340,-0.835), float4(0.340,-0.835, 0.470,-0.835),
    float4(0.300,-0.880, 0.480,-0.880), float4(0.380, 0.760, 0.290, 0.850),
    float4(0.290, 0.850, 0.120, 0.850), float4(0.460, 0.830, 0.460, 0.875),
    float4(-0.865,-0.420,-0.865,-0.500), float4(-0.865,-0.500,-0.800,-0.565),
    float4(-0.895, 0.120,-0.860, 0.085), float4(-0.860, 0.085,-0.860,-0.040),
    float4(0.300, 0.180, 0.400, 0.080), float4(0.400, 0.080, 0.400,-0.100),
    float4(0.400,-0.100, 0.480,-0.180), float4(0.320,-0.250, 0.420,-0.350),
    float4(0.420,-0.350, 0.480,-0.350), float4(0.450, 0.760, 0.450, 0.680),
    float4(0.100,-0.780, 0.100,-0.878), float4(0.140,-0.780, 0.140,-0.878),
    float4(0.180,-0.780, 0.180,-0.878), float4(0.220,-0.780, 0.220,-0.878),
    float4(0.545, 0.520, 0.600, 0.575), float4(0.600, 0.575, 0.600, 0.630),
    float4(0.395, 0.500, 0.345, 0.450), float4(0.345, 0.450, 0.345, 0.300)
};
constant float2 VIAS[24] = {
    float2(-0.040,-0.480), float2(0.060,-0.420), float2(0.160,-0.505), float2(0.380,-0.410),
    float2(0.490,-0.715), float2(0.270,-0.850), float2(0.470,-0.835), float2(0.120, 0.850),
    float2(-0.860,-0.040), float2(-0.800,-0.565), float2(0.400,-0.100), float2(0.480,-0.180),
    float2(0.480,-0.350), float2(0.290, 0.850), float2(0.300, 0.180), float2(0.460, 0.875),
    float2(0.100,-0.878), float2(0.140,-0.878), float2(0.180,-0.878), float2(0.220,-0.878),
    float2(0.600, 0.630), float2(0.345, 0.300), float2(0.420,-0.350), float2(0.270,-0.850)
};

// ----------------------------------------------------------------------------
// Glass shell SDFs
// ----------------------------------------------------------------------------
static inline float sdOuter(float3 p) {
    return sdExtrude(p.xy, float2(1.12, 1.12), 0.42, p.z, 0.0, 0.19, 0.085);
}
static inline float sdInner(float3 p) {
    return sdExtrude(p.xy, float2(0.935, 0.935), 0.17, p.z, 0.025, 0.11, 0.03);
}
static inline float sdCut(float3 p) {
    float3 pw = p - float3(WC, 0.0);
    float dW = sdCylZ(pw, 0.622, 0.285, 0.17, 0.02);
    float dF = sdExtrude(p.xy - float2(FADER_X, -0.11), float2(0.125, 0.42), 0.055, p.z, 0.285, 0.17, 0.02);
    return min(dW, dF);
}
static inline float sdGlass(float3 p) {
    return max(max(sdOuter(p), -sdInner(p)), -sdCut(p));
}

// ----------------------------------------------------------------------------
// Opaque scene
// ----------------------------------------------------------------------------
static inline float2 mapO(float3 p) {
    float2 res = float2(1e5, 0.0);

    // --- PCB board ---
    {
        float d = sdExtrude(p.xy, float2(0.905, 0.905), 0.20, p.z, -0.025, 0.050, 0.012);
        res = opU(res, float2(d, 1.0));
    }

    // --- Jog wheel ---
    {
        float2 q = p.xy - WC;
        float r = length(q);
        float ang = atan2(q.y, q.x);
        // base platter
        {
            float d = sdCylZ(float3(q, p.z), 0.606, 0.052, 0.032, 0.012);
            res = opU(res, float2(d, 20.0));
        }
        // knurled rim (64 teeth)
        {
            float tooth = 0.5 + 0.5 * cos(ang * 64.0);
            float rr = 0.577 + 0.008 * tooth;
            float re = 0.016;
            float d2 = r - (rr - re);
            float dz = abs(p.z - 0.1625) - (0.0875 - re);
            float2 w = float2(d2, dz);
            float d = min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - re;
            res = opU(res, float2(d, 6.0));
        }
        // top aluminium plate
        {
            float d = sdCylZ(float3(q, p.z), 0.506, 0.2565, 0.0215, 0.012);
            res = opU(res, float2(d, 5.0));
        }
        // obsidian ring (annulus around the recessed centre display)
        {
            float d = sdCylZ(float3(q, p.z), 0.196, 0.279, 0.012, 0.008);
            d = max(d, -(r - 0.140));
            res = opU(res, float2(d, 7.0));
        }
        // centre glass disc
        {
            float d = sdCylZ(float3(q, p.z), 0.140, 0.277, 0.008, 0.010);
            res = opU(res, float2(d, 21.0));
        }
        // orange indicator ring around centre glass
        {
            float d = sdCylZ(float3(q, p.z), 0.162, 0.2915, 0.004, 0.002);
            float dIn = r - 0.153;
            d = max(d, -dIn);
            res = opU(res, float2(d, 15.0));
        }
        // orange cue prism (annular sector)
        {
            float th0 = -0.60; // radians, towards camera-right
            float dth = atan2(sin(ang - th0), cos(ang - th0));
            float rMid = 0.400, rHalf = 0.150, thHalf = 0.165, rEnd = 0.020;
            float2 qq = float2(r - rMid, r * dth);
            float d2 = sdRoundBox2D(qq, float2(rHalf - rEnd, rMid * thHalf - rEnd), rEnd);
            float dz = abs(p.z - 0.2985) - (0.0285 - 0.014);
            float2 w = float2(d2, dz);
            float d = min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - 0.014;
            res = opU(res, float2(d, 8.0));
        }
    }

    // --- Tempo fader ---
    {
        float2 c = p.xy - float2(FADER_X, -0.11);
        // frame
        {
            float d = sdExtrude(c, float2(0.115, 0.415), 0.055, p.z, 0.040, 0.020, 0.010);
            res = opU(res, float2(d, 11.0));
        }
        // channel
        {
            float d = sdExtrude(c, float2(0.050, 0.365), 0.040, p.z, 0.040, 0.010, 0.006);
            res = opU(res, float2(d, 12.0));
        }
        // tick marks
        {
            float2 tc = p.xy - float2(FADER_X, 0.0);
            float ty = fmod(abs(tc.y - 0.0) + 0.5 * 0.0, 0.070) - 0.035;
            // ticks at x = +-0.088, y = -0.44 + k*0.070
            float tyy = fmod(tc.y + 0.44 + 0.035, 0.070) - 0.035;
            float2 tq = float2(abs(tc.x) - 0.086, tyy);
            float d = sdRoundBox(float3(tq, p.z - 0.0615), float3(0.013, 0.006, 0.004), 0.003);
            d = max(d, abs(tc.y + 0.11) - 0.36);
            res = opU(res, float2(d, 13.0));
        }
        // fader cap
        {
            float3 cp = p - float3(FADER_X, 0.085, 0.195);
            float d = sdRoundBox(cp, float3(0.145, 0.122, 0.080), 0.026);
            // three tactile grooves across the top (running along x)
            float gy = fmod(abs(cp.y) + 0.015, 0.060) - 0.030;
            float3 g1 = float3(cp.x, gy, cp.z - 0.086);
            float dg = sdRoundBox(g1, float3(0.20, 0.015, 0.034), 0.006);
            d = max(d, -dg);
            res = opU(res, float2(d, 22.0));
            // dark rubber grip strip down the centre (recessed)
            float dr = sdRoundBox(float3(cp.x, cp.y, cp.z - 0.058), float3(0.024, 0.096, 0.010), 0.007);
            res = opU(res, float2(dr, 12.0));
        }
    }

    // --- Pads ---
    {
        float3 q0 = p - float3(PAD0, 0.0);
        float3 q1 = p - float3(PAD1, 0.0);
        // base rings
        float db0 = sdExtrude(q0.xy, float2(0.195, 0.195), 0.080, p.z, 0.032, 0.014, 0.012);
        float db1 = sdExtrude(q1.xy, float2(0.195, 0.195), 0.080, p.z, 0.032, 0.014, 0.012);
        res = opU(res, float2(min(db0, db1), 19.0));
        // silicone pads
        float dp0 = sdExtrude(q0.xy, float2(0.170, 0.170), 0.065, p.z, 0.078, 0.060, 0.034);
        float dp1 = sdExtrude(q1.xy, float2(0.170, 0.170), 0.065, p.z, 0.078, 0.060, 0.034);
        res = opU(res, float2(min(dp0, dp1), 9.0));
    }

    // --- Safety-orange anodised edge block ---
    {
        float3 q = p - float3(0.985, 0.600, 0.165);
        float d = sdRoundBox(q, float3(0.145, 0.340, 0.145), 0.048);
        // groove across the top along x
        float dg = sdRoundBox(float3(q.x, abs(q.y) - 0.085, q.z - 0.150), float3(0.30, 0.009, 0.030), 0.006);
        d = max(d, -dg);
        res = opU(res, float2(d, 10.0));
    }

    // --- Chips + pins ---
    for (int i = 0; i < 4; i++) {
        float4 c = CHIPS[i];
        float3 q = p - float3(c.x, c.y, 0.047);
        float d = sdRoundBox(q, float3(c.z, c.w, 0.022), 0.008);
        res = opU(res, float2(d, 2.0));
        // pins along left and right edges
        int np = (i == 0) ? 8 : 6;
        float span = c.w * 1.55;
        float py = clamp((p.y - c.y) / span * 0.5 + 0.5, 0.0, 1.0);
        float k = floor(py * float(np - 1) + 0.5) / float(np - 1);
        float pinY = (k * 2.0 - 1.0) * span * 0.5;
        float2 pq = float2(abs(p.x - c.x) - (c.z + 0.016), p.y - c.y - pinY);
        float dp = sdRoundBox(float3(pq, p.z - 0.034), float3(0.018, 0.007, 0.008), 0.003);
        res = opU(res, float2(dp, 18.0));
    }

    // --- Brass capacitors ---
    for (int i = 0; i < 3; i++) {
        float4 c = CAPS[i];
        float3 q = p - float3(c.x, c.y, 0.025 + c.w * 0.5);
        float d = sdCylZ(q, c.z, 0.0, c.w * 0.5, 0.012);
        res = opU(res, float2(d, 3.0));
    }

    // --- Screws ---
    for (int i = 0; i < 4; i++) {
        float4 c = SCREWS[i];
        float3 q = p - float3(c.x, c.y, 0.025 + c.w * 0.5);
        float d = sdCylZ(q, c.z, 0.0, c.w * 0.5, 0.010);
        // hex socket
        float dh = max(sdHex2D(q.xy, c.z * 0.50), -(q.z - c.w * 0.5 + 0.014));
        dh = max(dh, -q.z - c.w * 0.5 + 0.004);
        d = max(d, -dh);
        res = opU(res, float2(d, 4.0));
    }

    // --- Amber LED strip along back edge ---
    {
        float3 q = p - float3(-0.32, 0.875, 0.055);
        float d = sdRoundBox(q, float3(0.255, 0.022, 0.024), 0.018);
        res = opU(res, float2(d, 14.0));
    }

    // --- small amber LED near top-left ---
    {
        float3 q = p - float3(-0.64, 0.862, 0.048);
        float d = sdRoundBox(q, float3(0.034, 0.017, 0.016), 0.014);
        res = opU(res, float2(d, 14.0));
    }

    // --- SMD components ---
    for (int i = 0; i < 18; i++) {
        float4 c = SMDS[i];
        float hy = abs(c.w);
        float3 q = p - float3(c.x, c.y, 0.025 + hy + 0.004);
        float d = sdRoundBox(q, float3(c.z, hy, 0.012), 0.005);
        res = opU(res, float2(d, c.w > 0.0 ? 16.0 : 17.0));
    }

    return res;
}

static inline float mapOd(float3 p) { return mapO(p).x; }

static inline float3 calcNormalO(float3 p) {
    const float e = 0.0014;
    const float2 k = float2(1.0, -1.0);
    return normalize(k.xyy * mapOd(p + k.xyy * e) + k.yyx * mapOd(p + k.yyx * e) +
                     k.yxy * mapOd(p + k.yxy * e) + k.xxx * mapOd(p + k.xxx * e));
}

// ----------------------------------------------------------------------------
// Environment (studio softboxes)
// ----------------------------------------------------------------------------
static inline float3 basisRight(float3 c) {
    float3 up = abs(c.z) < 0.95 ? float3(0.0, 0.0, 1.0) : float3(1.0, 0.0, 0.0);
    return normalize(cross(up, c));
}
static inline float3 softBox(float3 d, float3 c, float hw, float hh, float soft) {
    c = normalize(c);
    float cd = dot(d, c);
    if (cd <= 0.0) return float3(0.0);
    float3 r = basisRight(c);
    float3 u = cross(c, r);
    float x = dot(d, r) / cd;
    float y = dot(d, u) / cd;
    float m = smoothstep(hw + soft, hw, abs(x)) * smoothstep(hh + soft, hh, abs(y));
    return float3(m);
}

static inline float3 envMap(float3 d) {
    d = normalize(d);
    float up = clamp(d.z * 0.5 + 0.5, 0.0, 1.0);
    float3 c = mix(float3(0.022, 0.026, 0.036), float3(0.10, 0.115, 0.145), smoothstep(0.05, 0.70, up));
    c += float3(0.16, 0.18, 0.22) * smoothstep(0.50, 1.0, up);
    // big soft ceiling wash
    c += softBox(d, float3(-0.20, 0.10, 0.97), 1.10, 0.75, 0.35) * float3(0.68, 0.78, 0.92) * 0.34;
    // back key softbox: this is what top faces reflect towards the camera
    c += softBox(d, float3(-0.34, 0.44, 0.84), 0.24, 0.17, 0.09) * float3(1.00, 0.96, 0.91) * 2.9;

    // key softbox: top-left-front, big warm-white
    c += softBox(d, float3(-0.50, -0.50, 0.82), 0.50, 0.38, 0.12) * float3(1.00, 0.95, 0.88) * 9.0;
    // cool fill strip: right-front
    c += softBox(d, float3(0.93, -0.28, 0.30), 0.18, 0.60, 0.10) * float3(0.62, 0.80, 1.00) * 3.2;
    // broad front-right cool panel
    c += softBox(d, float3(0.52, -0.66, 0.52), 0.42, 0.30, 0.12) * float3(0.72, 0.84, 1.00) * 3.2;
    // rim strip: back-right-top
    c += softBox(d, float3(0.42, 0.80, 0.55), 0.10, 0.44, 0.07) * float3(0.84, 0.93, 1.00) * 4.8;
    // back-left warm kicker
    c += softBox(d, float3(-0.86, 0.30, 0.38), 0.10, 0.48, 0.07) * float3(1.00, 0.62, 0.34) * 1.9;
    // low orange bounce front-right
    c += softBox(d, float3(0.68, -0.66, 0.10), 0.28, 0.16, 0.20) * float3(1.00, 0.42, 0.16) * 1.2;
    // overhead small hot strip
    c += softBox(d, float3(-0.10, -0.10, 1.0), 0.07, 0.48, 0.07) * float3(1.0, 0.98, 0.95) * 1.6;
    // low front-left strip
    c += softBox(d, float3(-0.74, -0.56, 0.36), 0.12, 0.44, 0.08) * float3(0.72, 0.84, 1.0) * 1.4;
    // horizon strips: these catch on vertical glass walls and rounded edges only
    c += softBox(d, float3(0.95, 0.12, 0.24), 0.07, 0.46, 0.05) * float3(0.86, 0.94, 1.00) * 11.0;
    c += softBox(d, float3(-0.90, -0.34, 0.24), 0.07, 0.44, 0.05) * float3(1.00, 0.92, 0.82) * 8.5;
    c += softBox(d, float3(0.05, 0.98, 0.18), 0.42, 0.07, 0.05) * float3(0.90, 0.95, 1.00) * 8.5;
    // studio floor bounce: reflects in the front and right glass side walls
    c += softBox(d, float3(-0.30, -0.55, -0.75), 0.70, 0.45, 0.30) * float3(1.00, 0.95, 0.90) * 2.4;
    c += softBox(d, float3(0.55, 0.25, -0.78), 0.60, 0.45, 0.30) * float3(0.80, 0.88, 1.00) * 2.0;
    // crisp horizon strips that land on the rounded outer edges
    c += softBox(d, float3(-0.44, -0.08, -0.89), 0.34, 0.10, 0.07) * float3(1.00, 0.97, 0.92) * 4.5;
    c += softBox(d, float3(0.08, 0.56, -0.82), 0.32, 0.10, 0.07) * float3(0.86, 0.93, 1.00) * 4.0;
    c += softBox(d, float3(-0.64, 0.62, 0.10), 0.12, 0.36, 0.07) * float3(1.00, 0.86, 0.72) * 4.0;
    return c;
}

static inline float fresnelD(float cosi, float f0) {
    float m = clamp(1.0 - cosi, 0.0, 1.0);
    float m2 = m * m;
    return f0 + (1.0 - f0) * m2 * m2 * m;
}

static inline float softShadow(float3 ro, float3 rd, float tmin, float tmax, float k) {
    float res = 1.0;
    float t = tmin;
    for (int i = 0; i < 20; i++) {
        float h = mapOd(ro + rd * t);
        res = min(res, k * h / t);
        t += clamp(h, 0.015, 0.16);
        if (res < 0.004 || t > tmax) break;
    }
    return clamp(res, 0.0, 1.0);
}

static inline float calcAO(float3 p, float3 n) {
    float occ = 0.0, sca = 1.0;
    for (int i = 0; i < 5; i++) {
        float h = 0.012 + 0.050 * float(i);
        float d = mapOd(p + n * h);
        occ += (h - d) * sca;
        sca *= 0.72;
    }
    return clamp(1.0 - 2.6 * occ, 0.0, 1.0);
}

// PCB trace mask + via mask
static inline float traceMask(float2 xy) {
    float m = 0.0;
    for (int i = 0; i < 34; i++) {
        float4 s = TRACES[i];
        float d = sdSeg2D(xy, s.xy, s.zw);
        m = max(m, smoothstep(0.0075, 0.0045, d));
    }
    return m;
}
static inline float viaMask(float2 xy) {
    float m = 0.0;
    for (int i = 0; i < 24; i++) {
        float d = length(xy - VIAS[i]);
        float ring = smoothstep(0.019, 0.016, d) * smoothstep(0.006, 0.009, d);
        m = max(m, ring);
    }
    return m;
}

// ----------------------------------------------------------------------------
// Opaque shading
// ----------------------------------------------------------------------------
static inline float3 shadeOpaque(float3 p, float3 n, float3 rd, float mat, thread RNG &rng) {
    float3 albedo = float3(0.5);
    float metal = 0.0, rough = 0.5;
    float3 emis = float3(0.0);
    float3 n2 = n;

    if (mat < 1.5) { // PCB
        float3 base = float3(0.008, 0.024, 0.076);
        float v = 0.80 + 0.35 * hash21(floor(p.xy * 26.0));
        base *= v;
        float tm = traceMask(p.xy);
        float vm = viaMask(p.xy);
        float gm = max(tm, vm);
        albedo = mix(base, float3(0.95, 0.66, 0.27), gm);
        metal = gm * 0.92;
        rough = mix(0.42, 0.28, gm);
    } else if (mat < 2.5) { // chip epoxy
        albedo = float3(0.011, 0.012, 0.015);
        rough = 0.42;
        // subtle laser-marking lines on top
        if (n.z > 0.5) {
            float mk = step(0.86, hash21(floor(p.xy * 150.0))) * 0.0;
            albedo += mk;
        }
    } else if (mat < 3.5) { // brass capacitor
        albedo = float3(0.92, 0.67, 0.30);
        metal = 1.0; rough = 0.24;
        // top vent score
        if (n.z > 0.5) {
            float2 c = p.xy - float2(0.0);
            // nearest cap centre
            float best = 1e5; float2 bc = float2(0.0);
            for (int i = 0; i < 3; i++) {
                float d = length(p.xy - CAPS[i].xy);
                if (d < best) { best = d; bc = CAPS[i].xy; }
            }
            float2 q = p.xy - bc;
            float cr = min(abs(q.x), abs(q.y));
            float cross = smoothstep(0.006, 0.002, cr) * step(best, 0.040);
            albedo = mix(albedo, float3(0.18, 0.12, 0.06), cross * 0.85);
        }
    } else if (mat < 4.5) { // screw steel
        albedo = float3(0.70, 0.72, 0.76);
        metal = 1.0; rough = 0.20;
    } else if (mat < 5.5) { // wheel top: silky CNC lathe-turned anisotropic brushed aluminium
        float2 q = p.xy - WC;
        float r = length(q);
        float ang = atan2(q.y, q.x);
        // Smooth continuous concentric lathe micro-grooves + anisotropic sheen butterfly
        float micro = 0.5 + 0.30 * sin(r * 380.0) + 0.20 * sin(r * 740.0 + 1.3);
        float sheen = 0.78 + 0.26 * cos(2.0 * (ang + 0.52)) + 0.08 * cos(4.0 * (ang + 0.52));
        float3 radDir = normalize(float3(q.x, q.y, 0.0));
        n2 = normalize(n + radDir * (micro - 0.5) * 0.045);
        float groove = smoothstep(0.055, 0.0, abs(fract(r * 16.0) - 0.5));
        float tick = step(0.968, cos(ang * 24.0 + 0.4)) * step(0.452, r) * step(r, 0.484);
        albedo = float3(0.91, 0.92, 0.95) * sheen * (0.94 + 0.08 * micro) * (1.0 - 0.12 * groove);
        albedo = mix(albedo, float3(0.05, 0.05, 0.06), tick * 0.92);
        metal = 1.0; rough = 0.11 + 0.04 * (1.0 - micro) + 0.05 * groove;
        float2 cueC = 0.40 * float2(cos(-0.60), sin(-0.60));
        float cueD = length(q - cueC);
        emis = float3(1.00, 0.22, 0.03) * 0.38 * smoothstep(0.28, 0.08, cueD);
    } else if (mat < 6.5) { // knurled rim gunmetal
        albedo = float3(0.56, 0.58, 0.63);
        metal = 1.0; rough = 0.26;
    } else if (mat < 7.5) { // obsidian ring
        albedo = float3(0.012, 0.012, 0.016);
        metal = 0.0; rough = 0.10;
    } else if (mat < 8.5) { // orange cue prism (glowing acrylic)
        float2 q = p.xy - WC;
        float ang = atan2(q.y, q.x);
        float dth = atan2(sin(ang + 0.60), cos(ang + 0.60));
        float r = length(q);
        float mid = smoothstep(0.085, 0.0, abs(dth) * 0.40) * smoothstep(0.16, 0.02, abs(r - 0.40));
        albedo = float3(1.00, 0.20, 0.020);
        metal = 0.0; rough = 0.14;
        emis = float3(1.00, 0.14, 0.012) * (0.85 + 1.65 * mid) * (0.8 + 0.5 * smoothstep(0.27, 0.33, p.z));
    } else if (mat < 9.5) { // silicone pads
        float2 pc = (length(p.xy - PAD0) < length(p.xy - PAD1)) ? PAD0 : PAD1;
        float2 q = (p.xy - pc) / 0.170;
        float d = length(q);
        float top = smoothstep(0.08, 0.125, p.z);
        float core = smoothstep(1.05, 0.10, d);
        albedo = float3(0.72, 0.66, 0.56);
        rough = 0.60;
        float boost = (pc.x < -0.3) ? 1.0 : 0.86;
        emis = float3(1.00, 0.62, 0.32) * (0.20 + 0.95 * core) * top * boost;
    } else if (mat < 10.5) { // orange anodised block
        albedo = float3(0.97, 0.175, 0.016);
        metal = 0.72; rough = 0.25;
        emis = float3(0.070, 0.010, 0.0);
        float sp = hash21(floor(p.xy * 220.0 + p.z * 90.0));
        albedo *= 0.90 + 0.18 * sp;
    } else if (mat < 11.5) { // slot frame dark
        albedo = float3(0.010, 0.012, 0.016);
        metal = 0.15; rough = 0.50;
    } else if (mat < 12.5) { // channel / rubber
        albedo = float3(0.008, 0.009, 0.012);
        metal = 0.0; rough = 0.55;
    } else if (mat < 13.5) { // tick marks
        albedo = float3(1.0, 0.86, 0.66);
        emis = float3(1.0, 0.66, 0.34) * 1.8;
        rough = 0.4;
    } else if (mat < 14.5) { // amber LED strip
        albedo = float3(1.0, 0.55, 0.20);
        emis = float3(1.00, 0.46, 0.12) * 2.6;
        rough = 0.3;
    } else if (mat < 15.5) { // indicator ring
        albedo = float3(1.0, 0.3, 0.05);
        emis = float3(1.00, 0.28, 0.04) * 3.2;
        rough = 0.3;
    } else if (mat < 16.5) { // SMD tan
        albedo = float3(0.52, 0.40, 0.26);
        rough = 0.5;
    } else if (mat < 17.5) { // SMD dark/silver
        float sel = hash21(floor(p.xy * 90.0));
        if (sel > 0.55) { albedo = float3(0.68, 0.69, 0.72); metal = 1.0; rough = 0.26; }
        else { albedo = float3(0.030, 0.030, 0.036); rough = 0.45; }
    } else if (mat < 18.5) { // pins
        albedo = float3(0.72, 0.73, 0.76);
        metal = 1.0; rough = 0.22;
    } else if (mat < 19.5) { // pad base
        albedo = float3(0.035, 0.038, 0.048);
        metal = 0.6; rough = 0.32;
        emis = float3(1.00, 0.42, 0.16) * 0.30 * smoothstep(0.06, 0.02, abs(p.z - 0.046));
    } else if (mat < 20.5) { // wheel base platter
        albedo = float3(0.10, 0.11, 0.13);
        metal = 0.85; rough = 0.34;
    } else if (mat < 21.5) { // centre glass disc
        float2 q = p.xy - WC;
        float r = length(q);
        albedo = float3(0.004, 0.008, 0.017);
        rough = 0.04;
        emis = float3(0.010, 0.026, 0.060) * smoothstep(0.15, 0.0, r);
        float ang = atan2(q.y, q.x);
        float dth = atan2(sin(ang + 0.60), cos(ang + 0.60));
        float arc = smoothstep(0.016, 0.006, abs(r - 0.098)) * smoothstep(0.95, 0.80, abs(dth));
        emis += float3(1.00, 0.30, 0.05) * arc * 1.5;
    } else if (mat < 22.5) { // fader cap silky CNC brushed aluminium
        float brush = 0.5 + 0.5 * sin(p.x * 260.0 + sin(p.y * 28.0) * 0.4);
        n2 = normalize(n + float3(0.0, 1.0, 0.0) * (brush - 0.5) * 0.025);
        albedo = float3(0.86, 0.88, 0.92) * (0.93 + 0.07 * brush);
        metal = 1.0; rough = 0.14 + 0.04 * brush;
    }

    float3 v = -rd;
    float ao = calcAO(p, n);
    float3 col = emis;

    // ambient
    float3 amb = float3(0.032, 0.038, 0.052) + float3(0.055, 0.060, 0.075) * max(n.z, 0.0);
    col += albedo * (1.0 - metal) * amb * ao;

    // image-based specular
    float3 F0 = mix(float3(0.04), albedo, metal);
    float3 R = reflect(rd, n2);
    float3 rj = normalize(R + rngUnit(rng) * rough * 0.55);
    float3 envSpec = envMap(rj);
    float ndv = clamp(dot(n2, v), 0.0, 1.0);
    float3 Fenv = F0 + (max(float3(1.0 - rough), F0) - F0) * pow(1.0 - ndv, 5.0);
    col += envSpec * Fenv * ao * (0.55 + 0.45 * (1.0 - rough)) * mix(0.35, 1.0, metal);

    // direct lights
    float3 L, lc;
    float ndl, sh, atten;

    // key
    L = normalize(float3(-0.45, -0.55, 0.85)); lc = float3(1.00, 0.94, 0.86) * 3.4;
    ndl = max(dot(n2, L), 0.0);
    if (ndl > 0.0) {
        sh = softShadow(p + n * 0.006, L, 0.02, 2.2, 9.0);
        float3 H = normalize(L + v);
        float ndh = max(dot(n2, H), 0.0), vdh = max(dot(v, H), 0.0);
        float a = rough * rough; float a2 = a * a;
        float D = a2 / (3.14159 * pow(ndh * ndh * (a2 - 1.0) + 1.0, 2.0));
        float kk = a * 0.5;
        float G = (ndv / (ndv * (1.0 - kk) + kk)) * (ndl / (ndl * (1.0 - kk) + kk));
        float3 F = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
        float3 spec = (D * G * F / (4.0 * ndv * ndl + 0.001)) * ndl;
        col += lc * sh * (albedo * (1.0 - metal) * ndl * 0.3183 + spec);
    }

    // fill (unshadowed)
    L = normalize(float3(0.90, -0.30, 0.34)); lc = float3(0.60, 0.76, 1.00) * 0.55;
    ndl = max(dot(n2, L), 0.0);
    if (ndl > 0.0) {
        float3 H = normalize(L + v);
        float ndh = max(dot(n2, H), 0.0), vdh = max(dot(v, H), 0.0);
        float a = rough * rough; float a2 = a * a;
        float D = a2 / (3.14159 * pow(ndh * ndh * (a2 - 1.0) + 1.0, 2.0));
        float kk = a * 0.5;
        float G = (ndv / (ndv * (1.0 - kk) + kk)) * (ndl / (ndl * (1.0 - kk) + kk));
        float3 F = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
        float3 spec = (D * G * F / (4.0 * ndv * ndl + 0.001)) * ndl;
        col += lc * (albedo * (1.0 - metal) * ndl * 0.3183 + spec);
    }

    // rim
    L = normalize(float3(0.36, 0.84, 0.56)); lc = float3(0.84, 0.93, 1.00) * 2.8;
    ndl = max(dot(n2, L), 0.0);
    if (ndl > 0.0) {
        sh = softShadow(p + n * 0.006, L, 0.02, 2.2, 7.0);
        float3 H = normalize(L + v);
        float ndh = max(dot(n2, H), 0.0), vdh = max(dot(v, H), 0.0);
        float a = rough * rough; float a2 = a * a;
        float D = a2 / (3.14159 * pow(ndh * ndh * (a2 - 1.0) + 1.0, 2.0));
        float kk = a * 0.5;
        float G = (ndv / (ndv * (1.0 - kk) + kk)) * (ndl / (ndl * (1.0 - kk) + kk));
        float3 F = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
        float3 spec = (D * G * F / (4.0 * ndv * ndl + 0.001)) * ndl;
        col += lc * sh * (albedo * (1.0 - metal) * ndl * 0.3183 + spec);
    }

    // warm bounce (unshadowed)
    L = normalize(float3(0.70, -0.66, 0.12)); lc = float3(1.00, 0.42, 0.15) * 1.25;
    ndl = max(dot(n2, L), 0.0);
    if (ndl > 0.0) {
        col += lc * albedo * (1.0 - metal) * ndl * 0.3183;
        float3 H = normalize(L + v);
        float vdh = max(dot(v, H), 0.0);
        float3 F = F0 + (1.0 - F0) * pow(1.0 - vdh, 5.0);
        col += lc * F * pow(max(dot(n2, H), 0.0), 24.0) * 0.15;
    }

    return col;
}

// ----------------------------------------------------------------------------
// Tracing
// ----------------------------------------------------------------------------
struct Hit { float t; float mat; bool hit; };

static inline Hit marchOpaque(float3 ro, float3 rd, float tmax) {
    Hit h; h.t = 0.0; h.mat = 0.0; h.hit = false;
    float t = 0.01;
    for (int i = 0; i < 140; i++) {
        float3 p = ro + rd * t;
        float2 d = mapO(p);
        if (d.x < 0.0012) { h.t = t; h.mat = d.y; h.hit = true; return h; }
        t += d.x * 0.92;
        if (t > tmax) break;
    }
    return h;
}

static inline float3 calcNormalGlassO(float3 p) {
    const float e = 0.0016; const float2 k = float2(1.0, -1.0);
    return normalize(k.xyy * sdOuter(p + k.xyy * e) + k.yyx * sdOuter(p + k.yyx * e) +
                     k.yxy * sdOuter(p + k.yxy * e) + k.xxx * sdOuter(p + k.xxx * e));
}
static inline float3 calcNormalGlassI(float3 p) {
    const float e = 0.0016; const float2 k = float2(1.0, -1.0);
    return normalize(k.xyy * sdInner(p + k.xyy * e) + k.yyx * sdInner(p + k.yyx * e) +
                     k.yxy * sdInner(p + k.yxy * e) + k.xxx * sdInner(p + k.xxx * e));
}
static inline float3 calcNormalGlassC(float3 p) {
    const float e = 0.0016; const float2 k = float2(1.0, -1.0);
    return normalize(k.xyy * sdCut(p + k.xyy * e) + k.yyx * sdCut(p + k.yyx * e) +
                     k.yxy * sdCut(p + k.yxy * e) + k.xxx * sdCut(p + k.xxx * e));
}

static inline float marchGlassOuter(float3 ro, float3 rd, float tmax) {
    float t = 0.05;
    for (int i = 0; i < 90; i++) {
        float d = sdOuter(ro + rd * t);
        if (d < 0.0012) return t;
        t += d * 0.9;
        if (t > tmax) break;
    }
    return -1.0;
}

// returns premultiplied colour + alpha
// Simplified single-refraction glass: enter outer shell, bend the ray, look straight
// through the frosted polycarbonate at the opaque interior. Clean, no TIR noise.
static inline float4 traceGlass(float3 ro, float3 rd, float tEntry, thread RNG &rng, int dbg) {
    float3 n0 = calcNormalGlassO(ro + rd * tEntry);
    float cosi = clamp(dot(-rd, n0), 0.0, 1.0);
    float F = fresnelD(cosi, 0.042);
    float3 rr = reflect(rd, n0);
    float3 refl = envMap(normalize(rr + rngUnit(rng) * 0.03)) * 1.0;

    const float IOR = 1.58;
    float3 rd1 = refract(rd, n0, 1.0 / IOR);
    if (dot(rd1, rd1) < 0.25) rd1 = rr;
    float frost = 0.022;
    rd1 = normalize(rd1 + rngUnit(rng) * frost);

    // distance from the glass entry surface through the body
    float3 q = ro + rd * tEntry - n0 * 0.004;
    Hit h = marchOpaque(q, rd1, 3.2);
    float4 behind = float4(0.0);
    // actual glass thickness along this ray (top pane ~0.065, side walls ~0.19)
    float thick = mix(0.95, 0.065, clamp(n0.z, 0.0, 1.0));
    float path = thick + 0.90; // no opaque behind: thick scattering path through the rim
    if (h.hit) {
        float3 hp = q + rd1 * h.t;
        float3 hn = calcNormalO(hp);
        behind = float4(shadeOpaque(hp, hn, rd1, h.mat, rng), 1.0);
        path = thick;
    } else {
        // second, stronger refraction bends toward the deck body: lets the
        // interior show through the thick rim with a refracted, layered look
        float3 entryP = ro + rd * tEntry;
        float3 cdir = normalize(float3(0.0, 0.0, 0.03) - entryP);
        float3 rd2 = normalize(rd1 + cdir * 0.55 + rngUnit(rng) * 0.012);
        Hit h2 = marchOpaque(q, rd2, 3.2);
        if (h2.hit) {
            float3 hp2 = q + rd2 * h2.t;
            float3 hn2 = calcNormalO(hp2);
            behind = float4(shadeOpaque(hp2, hn2, rd2, h2.mat, rng), 1.0) * 0.62;
            path = thick + 0.50;
        }
    }

    // frosted off-white polycarbonate body
    float3 sigma = float3(0.66, 0.60, 0.55);
    float3 T = exp(-sigma * path);
    float3 frostCol = float3(0.94, 0.925, 0.90);
    float3 bodyRGB = T * behind.rgb + (1.0 - T) * frostCol;
    float Ta = (T.x + T.y + T.z) / 3.0;
    float bodyA = Ta * behind.a + (1.0 - Ta);

    // a second, softer highlight from the exit side gives the glass some sparkle
    float3 rdOut = refract(rd1, -n0, IOR);
    if (dot(rdOut, rdOut) < 0.25) rdOut = rd1;
    float F2 = F * 0.18;
    float3 refl2 = envMap(normalize(rdOut + rngUnit(rng) * 0.05)) * 0.8;
    float3 bodyPremult = (1.0 - F2) * bodyRGB + F2 * refl2 * bodyA;

    // scale the near-normal mirror term down so the flat top stays readable;
    // grazing silhouette/bevel reflections keep their full punch
    float Fr = F * 0.42;
    float3 outRGB = Fr * refl + (1.0 - Fr) * bodyPremult;
    float outA = Fr + (1.0 - Fr) * bodyA;
    if (dbg == 1) return float4(path * 0.2, behind.a, Ta, 1.0);
    if (dbg == 7) return float4(F * 2.0, clamp(refl.r * 0.1, 0.0, 1.0), T.x, 1.0);
    return float4(outRGB, outA);
}

// ----------------------------------------------------------------------------
// Kernel
// ----------------------------------------------------------------------------
kernel void renderIcon(texture2d<float, access::write> out [[texture(0)]],
                       constant Params &P [[buffer(0)]],
                       uint2 gid [[thread_position_in_grid]]) {
    uint W = out.get_width();
    uint H = out.get_height();
    if (gid.x >= W || gid.y >= H) return;

    float3 ro = P.camPos;
    float3 fwd = normalize(P.target - ro);
    float3 right = normalize(cross(fwd, float3(0.0, 0.0, 1.0)));
    float3 up = cross(right, fwd);
    float aspect = float(W) / float(H);

    int spp = int(P.spp);
    float3 accCol = float3(0.0);
    float accA = 0.0;

    for (int s = 0; s < spp; s++) {
        RNG rng;
        rng.state = (gid.x * 1973u + gid.y * 9277u + uint(P.seed) * 26699u + uint(s) * 7919u) | 1u;

        float2 uv = (float2(gid) + float2(rnd(rng), rnd(rng))) / float2(W, H);
        float2 ndc = uv * 2.0 - 1.0;
        float3 rd = normalize(fwd * P.focal + right * ndc.x * aspect + up * ndc.y);

        float tG = marchGlassOuter(ro, rd, 14.0);
        if (P.flags > 0.5 && P.flags < 1.5) tG = -1.0;
        Hit hO = marchOpaque(ro, rd, tG > 0.0 ? tG : 12.0);

        float3 col = float3(0.0);
        float a = 0.0;
        if (hO.hit && (tG < 0.0 || hO.t < tG)) {
            float3 hp = ro + rd * hO.t;
            float3 hn = calcNormalO(hp);
            col = shadeOpaque(hp, hn, rd, hO.mat, rng);
            if (P.flags > 1.5) { col = float3(hO.mat / 24.0, fract(hO.mat * 0.37), hO.mat == 0.0 ? 0.0 : 1.0) * 4.0; }
            a = 1.0;
        } else if (tG > 0.0) {
            float4 g = traceGlass(ro, rd, tG, rng, int(P.flags) - 3);
            col = g.rgb; a = g.a;
            if (P.flags > 2.5) a = 1.0;
        }
        accCol += col;
        accA += a;
    }

    float inv = 1.0 / float(spp);
    out.write(float4(accCol * inv, accA * inv), gid);
}
