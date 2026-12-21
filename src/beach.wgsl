struct Frame {
    size: vec2f,
    time: f32,
    seed: u32,
    yaw: f32,
    pitch: f32,
    along: f32,
    eye: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var field: texture_2d<f32>;
@group(0) @binding(2) var linearRepeat: sampler;

const sun = vec3f(-0.36, 0.079, 0.9296);
const honey = vec3f(1.0, 0.72, 0.36);
var<private> offset: vec2f;
var<private> pixel: f32;

@vertex
fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let corner = array(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3));
    return vec4f(corner[index], 0, 1);
}

fn noise(p: vec2f) -> f32 {
    return textureSampleLevel(field, linearRepeat, (p + offset) / 512.0, 0.0).r;
}

// Attenuate each octave as a pixel's footprint reaches its wavelength.
fn detail(p: vec2f, footprint: f32) -> f32 {
    return (noise(p) - 0.5) * (1.0 - smoothstep(0.35, 1.3, footprint));
}

fn terrain(p: vec2f, footprint: f32) -> f32 {
    var uv = p;
    var span = footprint;
    var amplitude = 0.52;
    var value = 0.5;
    for (var i = 0; i < 6; i++) {
        value += amplitude * detail(uv, span);
        uv = mat2x2f(1.64, 1.23, -1.23, 1.64) * uv + vec2f(8.3, 0.2);
        span *= 2.05;
        amplitude *= 0.52;
    }
    return value;
}

fn atmosphere(ray: vec3f) -> vec3f {
    let altitude = max(0.0, ray.y);
    let radius = distance(ray, sun);
    let warmth = exp(-2.5 * radius);
    let horizon = mix(vec3f(0.77, 0.69, 0.66), vec3f(1.13, 0.61, 0.29), warmth);
    let high = mix(vec3f(0.52, 0.72, 0.80), vec3f(0.09, 0.26, 0.45), sqrt(altitude));
    let blush = mix(horizon, vec3f(1.0, 0.85, 0.65), 0.64 * smoothstep(0.0, 0.16, altitude));
    var color = mix(blush, high, smoothstep(0.0, 0.49, altitude));
    color += vec3f(0.24, 0.18, 0.08) * exp(-5.8 * radius);
    color += vec3f(0.56, 0.42, 0.16) * exp(-23.0 * radius);
    return color;
}

fn sky(ray: vec3f, blur: f32) -> vec3f {
    var color = atmosphere(ray);
    let radius = distance(ray, sun);
    let altitude = max(0.0, ray.y);
    let projection = 1.6 / (altitude + 0.085);
    let uv = ray.xz * projection;
    let cover = terrain(uv, blur * projection * projection);
    let wisps = terrain(uv * 3.6 + vec2f(4, 2), blur * projection * projection * 3.6);
    let density = cover + 0.26 * (wisps - 0.5);
    let opacity = smoothstep(0.54, 0.76, density) * smoothstep(0.012, 0.065, altitude);
    let rim = 1.0 - smoothstep(0.59, 0.74, density);
    let lit = mix(vec3f(0.87, 0.74, 0.69), vec3f(1.17, 0.89, 0.62), exp(-2.4 * radius));
    let cloud = mix(vec3f(0.49, 0.45, 0.49), lit, 0.38 + 0.52 * rim);
    color = mix(color, cloud, opacity * 0.68 * smoothstep(0.03, 0.22, radius));
    let disk = 1.0 - smoothstep(0.012 - blur, 0.012 + blur, radius);
    return color + vec3f(1.0, 0.92, 0.74) * (disk + 0.42 * exp(-74.0 * radius));
}

// Successive folds of the Santa Monica Mountains, seen through sea haze.
fn headlands(background: vec3f, ray: vec3f) -> vec3f {
    var color = background;
    let x = ray.x;
    let y = ray.y;
    let coast = vec2f(x, ray.z);
    for (var i = 0; i < 3; i++) {
        let layer = f32(i);
        let base = -frame.eye * (0.001 + 0.005 * layer * layer) + max(x, 0.0) * layer * 0.016;
        let height = 0.044 + 0.069 * layer;
        let slope = smoothstep(-0.23 + 0.24 * layer, 0.22 + 0.26 * layer, x);
        let range = coast * (6.0 + layer) + layer * 12.7;
        let shape = terrain(range, pixel * 7.0);
        let dunes = terrain(range * 2.7 + vec2f(0, 21.7), pixel * 19.0);
        let foot = base + layer * (0.025 * (dunes - 0.5) - 0.006 * slope);
        let ridge = base + slope * height * (0.22 + 1.18 * shape);
        let silhouette = smoothstep(foot - pixel, foot + pixel, y)
                         * (1.0 - smoothstep(ridge - pixel, ridge + pixel, y))
                         * smoothstep(0.0, 0.012, slope);
        let face = vec2f(x * 44.0 + y * 12.0, y * 15.0 + 8.3 * layer);
        let gullies = terrain(face, pixel * 36.0);
        let sunlight = smoothstep(0.35, 0.86, gullies + 0.16 * (shape - 0.5));
        let cliff = mix(vec3f(0.17, 0.16, 0.185), vec3f(0.51, 0.34, 0.22), sunlight);
        let scrub = terrain(vec2f(x, y) * 158.0, pixel * 158.0);
        let foothill = vec3f(0.26, 0.21, 0.18) + (scrub - 0.45) * vec3f(0.39, 0.32, 0.23);
        let rock = mix(foothill, cliff, smoothstep(0.0, 0.027, y - foot - 0.007 * scrub));
        let haze = vec3f(0.87, 0.63, 0.51) + 0.07 * exp(-2.6 * abs(x - sun.x));
        let shade = exp(-abs(y - foot) * 87.0) * slope * layer * 0.115;
        color = mix(color * (1.0 - shade), mix(haze, rock, 0.26 + 0.30 * layer), silhouette);
    }
    return color;
}

fn sand(p: vec2f, ray: vec3f, span: f32, wet: f32) -> vec3f {
    let bands = terrain(p * vec2f(1.3, 0.64), span);
    let phase = p.x * 39.0 + p.y * 12.0 + 22.0 * bands;
    let ripples = sin(phase + 0.73 * sin(phase)) * (1.0 - smoothstep(0.009, 0.043, span));
    let grain = detail(p * 290.0, span * 290.0) + detail(p * 98.0, span * 98.0);
    let mineral = 0.16 * (bands - 0.5) + grain * 0.19 + 0.028 * ripples;
    let dunes = terrain(p * vec2f(0.36, 0.14), span * 0.26);
    let dry = vec3f(0.77, 0.56, 0.37) + mineral + 0.22 * (dunes - 0.5);
    let damp = vec3f(0.39, 0.26, 0.21) + mineral * 0.56;
    var color = mix(dry, damp, sqrt(wet));
    let roughness = detail(p * 8.0, span * 8.0) * 0.027 + ripples * 0.005;
    let reflection = normalize(vec3f(ray.x, -ray.y + roughness, ray.z));
    let sheen = sky(reflection, max(0.009, pixel));
    let grazing = pow(1.0 - abs(ray.y), 3.6);
    let strength = wet * wet * (0.15 + 0.74 * grazing) + 0.1 * grazing;
    color = mix(color, sheen, strength);
    let flare = (reflection - sun) * vec3f(10, 4, 10);
    return color + honey * (0.34 * strength * exp(-dot(flare, flare)));
}

fn rippleSlope(uv: vec2f, span: f32) -> vec2f {
    let a = detail(uv, span);
    return vec2f(detail(uv + vec2f(0.46, 0), span),
                 detail(uv + vec2f(0, 0.46), span)) - a;
}

fn ocean(p: vec2f, ray: vec3f, span: f32, depth: f32, bottom: vec3f) -> vec3f {
    let t = frame.time;
    let offshore = smoothstep(0.0, 2.8, depth);
    let group = terrain(p * vec2f(0.22, 0.16) - vec2f(0.23 * t, 0.0), span * 0.2);
    let swellField = detail(p * vec2f(0.17, 0.29) + vec2f(0, 0.14 * t), span * 0.29);
    let phase = 1.36 * p.x - 0.13 * p.y - 1.84 * t + 5.1 * group + 2.3 * swellField;
    let resolved = 1.0 - smoothstep(0.09, 0.60, span);
    let swell = sin(phase) * resolved;
    let crest = smoothstep(0.28, 1.0, swell);

    let drift = p - vec2f(0.46, 0.12) * t;
    let chop = rippleSlope(drift * vec2f(3.4, 1.79), span * 2.8);
    let cross = rippleSlope((p - vec2f(0.22, -0.16) * t) * vec2f(11, 7), span * 9.0);
    let capillary = rippleSlope(drift * vec2f(31, 21), span * 28.0);
    let heave = rippleSlope((p - vec2f(1.1, -0.19) * t) * vec2f(1.17, 0.62), span);
    var slope = 0.31 * chop + 0.22 * cross + 0.095 * capillary + 0.14 * heave;
    slope += vec2f(0.097, -0.015) * cos(phase) * (1.0 + crest) * offshore * resolved;

    // As metre-scale waves merge, use a sky-relative distribution of
    // distant facets. The horizon stays detailed when the camera turns.
    let horizonUV = vec2f(71.0 * ray.x - 37.0 * ray.z, 283.0 * ray.y);
    let farChop = rippleSlope(horizonUV - vec2f(0.53, 0.32) * t, pixel * 283.0);
    let farSwell = rippleSlope(horizonUV * vec2f(0.37, 0.51) - vec2f(0.22, 0.29) * t, pixel * 145.0);
    slope += (0.17 * farChop + 0.10 * farSwell) * smoothstep(0.03, 0.38, span)
             * smoothstep(0.0, 0.028, -ray.y);
    slope *= 0.38 + 0.62 * offshore;
    let normal = normalize(vec3f(-slope.x, 1, -slope.y));
    let reflected = reflect(ray, normal);
    let skyLight = atmosphere(reflected);
    let facing = clamp(dot(-ray, normal), 0.0, 1.0);
    let fresnel = 0.075 + 0.70 * pow(1.0 - facing, 4.2);
    let sea = mix(vec3f(0.08, 0.20, 0.245), vec3f(0.10, 0.43, 0.415), group * 0.63 + 0.38 * crest);
    let through = mix(bottom * vec3f(0.87, 0.92, 0.97), sea, offshore);
    var color = mix(through, skyLight, fresnel * smoothstep(-0.14, 0.10, reflected.y));

    // The unresolved facets at a distance broaden the sun's reflection.
    let delta = reflected - sun;
    let spread = smoothstep(0.02, 0.6, span);
    let width = 0.023 + 0.07 * spread + pixel;
    let angle2 = dot(delta, delta);
    let sparkle = exp(-angle2 / (width * width)) * mix(2.4, 0.15, spread);
    let glow = exp(-angle2 * 42.0) * 0.37;
    color += honey * (sparkle + glow);
    let breakage = crest * smoothstep(0.43, 0.69, group) * offshore;
    color = mix(color, vec3f(1.0, 0.85, 0.68), 0.78 * breakage);
    return mix(color, vec3f(0.40, 0.40, 0.45), 0.48 * smoothstep(0.55, 5.0, span));
}

fn shore(ray: vec3f) -> vec3f {
    // Intersect the view with the sloping beach or the mean sea plane.
    let slope = 0.042 * max(ray.x, 0.0);
    let descent = max(slope - ray.y, 0.001);
    let distanceM = frame.eye / descent;
    let p = vec2f(0.37, frame.along) + distanceM * ray.xz;
    let span = distanceM * pixel / max(0.035, descent);
    let across = distanceM * pixel;
    let meander = 0.74 * detail(p * 0.077, span * 0.077);
    let tide = sin(frame.time * 0.86 - p.y * 0.34 + 0.44) * (1.0 - smoothstep(0.45, 2.8, span));
    let flow = p - vec2f(tide * 0.55, frame.time * 0.035);
    let billows = terrain(flow * vec2f(2.5, 1.42), span * 2.0);
    let edge = 0.15 + 0.50 * tide + meander + 0.40 * (billows - 0.5);
    let depth = edge - p.x;
    let wet = 1.0 - smoothstep(0.69, 2.42, p.x - meander + (billows - 0.5) * 0.12);
    let haze = smoothstep(25.0, 130.0, distanceM);
    let bottom = mix(sand(p, ray, span, wet), vec3f(0.85, 0.63, 0.52), haze * 0.67);
    let aa = max(0.002, min(1.0, across + span * (abs(ray.x) + 0.12)));
    if (depth < -aa - 0.05) {
        return bottom;
    }

    var color = ocean(p, ray, span, depth, bottom);
    let bubbles = terrain(flow * 18.0 + billows * 3.0, span * 18.0);
    let scatter = detail(flow * 95.0, span * 95.0);
    let lace = 0.55 * billows + 0.45 * bubbles + 0.09 * scatter;
    let rim = exp(-abs(depth) * 27.0) * (1.0 - smoothstep(0.01, 0.08, aa));
    let threshold = 0.44 + 0.24 * smoothstep(0.0, 0.95, depth) - 0.27 * rim;
    let soft = 0.12 * smoothstep(0.012, 0.12, span);
    let foam = smoothstep(threshold - 0.048 - soft, threshold + 0.033 + soft, lace);
    let froth = mix(vec3f(0.63, 0.63, 0.66), vec3f(1.0, 0.92, 0.75),
                    clamp(0.34 + 0.38 * rim + 0.40 * bubbles + 0.5 * scatter, 0.0, 1.0));
    color = mix(color, froth, foam * (1.0 - smoothstep(1.1, 3.4, depth)));
    let shadow = 1.0 - 0.37 * exp(-abs(depth + 0.009) * 85.0) * (1.0 - smoothstep(0.005, 0.03, aa));
    return mix(bottom * shadow, color, smoothstep(-aa, aa, depth));
}

@fragment
fn beach(@builtin(position) position: vec4f) -> @location(0) vec4f {
    let key = frame.seed * 1664525u + 1013904223u;
    offset = vec2f(f32(key & 65535u), f32(key >> 16u)) / 128.0;
    let aspect = frame.size.x / frame.size.y;
    let portrait = 1.0 - smoothstep(0.46, 1.76, aspect);
    let lens = mix(0.46, 0.88, portrait);
    pixel = 2.0 * lens / frame.size.y;
    let screen = (position.xy - 0.5 * frame.size) * vec2f(pixel, -pixel);
    let yaw = frame.yaw + mix(0.036, -0.11, portrait);
    let pitch = frame.pitch - atan(lens * 0.19);
    let forward = vec3f(sin(yaw), 0, cos(yaw));
    let right = vec3f(cos(yaw), 0, -sin(yaw));
    let ray = normalize(right * screen.x + forward * (cos(pitch) - screen.y * sin(pitch))
                        + vec3f(0, sin(pitch) + screen.y * cos(pitch), 0));

    let horizon = ray.y - 0.042 * max(ray.x, 0.0);
    var color = vec3f(0.0);
    if (horizon > -pixel) {
        color = sky(ray, pixel);
    }
    if (horizon < pixel) {
        color = mix(shore(ray), color, smoothstep(-pixel, pixel, horizon));
    }
    if (ray.x > -0.24 && ray.y > -0.045 && ray.y < 0.31) {
        color = headlands(color, ray);
    }

    let vignette = dot(screen, screen);
    color *= 1.0 - 0.09 * vignette / (1.0 + vignette);
    let dither = (noise(position.xy) - 0.5) / 255.0;
    return vec4f(color + dither, 1.0);
}
