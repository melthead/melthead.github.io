// show-stage-gl.js — the stage drawn on the graphics card (WebGL2): haze, laser beams and sheets, the LED board,
// the truss wash. One fragment shader, run for every pixel, 60 times a second.
//
// How the haze works: a 2-octave noise field drifting slowly in x, y and time gives a fog density between about
// 0.3 and 1 at every pixel. Light only shows where there is fog to scatter it, so every beam is MULTIPLIED by that
// density: that is what makes beams look cut through rolling smoke instead of drawn on top of it.
// How a beam works: the distance from the pixel to the beam's line gives a hard 1–2 px core (which blooms toward
// white, like a real green laser) and a narrow glow. Beams run off the screen at constant width, as real ones do.
// A sheet is a filled wedge (a laser scanning so fast it looks like a plane) with brighter edges.
// At the end everything is tone-mapped (1 - e^-x), so stacked light rolls off softly instead of clipping to white.
// Returns null if WebGL2 is not available; the page then draws a simpler 2D version from the same poses.
(function (global) {
  'use strict';
  const VS = `#version 300 es
in vec2 a; out vec2 uv; void main(){ uv = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }`;
  const FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes; uniform float uTime, uFog, uWall, uRings, uBeat, uWash, uHue, uHue2, uKick;
uniform vec4 uHead[2];   // x, y (0..1), angle, on
uniform vec4 uHeadB[2];  // mode (0 beam, 1 sheet), fan (half-width, radians), rays, previous angle
uniform vec3 uLaser;
uniform vec2 uView;      // which slice of the stage this screen shows, in TV widths: (left edge, width). The TV is (0, 1)
uniform float uBeam;     // beam thickness on a real show screen (0 = one step per pixel, as the small preview draws)
uniform float uOver;     // how much the lasers dim where they cross the lit board, 0..1 (the Party page leaves it at 0)
uniform float uDim;      // brightness of everything, 0..1 (Calm turns it down)
uniform vec4 uKey[4];    // your live notes: x (0..1), angle, on, hue

float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
vec3 hsv(float h, float s, float v){ vec3 k = clamp(abs(mod(h * 6.0 + vec3(0,4,2), 6.0) - 3.0) - 1.0, 0.0, 1.0); return v * mix(vec3(1), k, s); }

// light from one ray: hard core + narrow glow, constant along its length
float ray(vec2 p, vec2 org, float ang, float px){
  vec2 d = vec2(cos(ang), sin(ang)), v = p - org; float along = dot(v, d); if (along < 0.0) return 0.0;
  float perp = abs(d.x * v.y - d.y * v.x);
  return exp(-pow(perp / (1.2 * px), 2.0)) * 1.6 + exp(-perp / (10.0 * px)) * 0.5 + exp(-perp / (45.0 * px)) * 0.12;
}
// a wedge between two angles (a sheet, or the smear of a fast move), brighter at its two edges
float wedge(vec2 p, vec2 org, float a0, float a1, float px, float edge){
  vec2 v = p - org; float a = atan(v.y, v.x); float lo = min(a0, a1), hi = max(a0, a1);
  if (a < lo - 0.02 || a > hi + 0.02) return 0.0;
  float r = length(v), e = min(abs(a - lo), abs(a - hi)) * r;
  return 0.11 * smoothstep(lo - 0.02, lo, a) * (1.0 - smoothstep(hi, hi + 0.02, a)) + exp(-e / (2.0 * px)) * 0.9 * edge;
}

void main(){
  float asp = 16.0 / 9.0, px = max(1.0 / uRes.y, uBeam / 720.0);
  vec2 p = vec2((uView.x + uv.x * uView.y) * asp, uv.y);
  // haze density 0.3..1, drifting; thicker low down
  float n = noise(vec3(p * 2.3 + vec2(uTime * 0.035, 0.0), uTime * 0.05)) * 0.65 + noise(vec3(p * 5.1 - vec2(0.0, uTime * 0.02), uTime * 0.08 + 3.0)) * 0.35;
  float fog = mix(0.12, 1.0, pow(n, 1.7)) * (0.3 + 0.7 * uFog) * (1.0 + 0.5 * (1.0 - uv.y));
  vec3 col = vec3(0.0);
  // LED board: tiles with dark gaps; chord gradient, plus rings leaving the centre on each beat
  vec2 bmin = vec2(0.2 * asp, 0.4), bmax = vec2(0.8 * asp, 0.9);
  if (p.x > bmin.x && p.x < bmax.x && p.y > bmin.y && p.y < bmax.y){
    vec2 q = (p - bmin) / (bmax - bmin), tile = vec2(96.0, 40.0), t = fract(q * tile);
    float gap = mix(0.45, 1.0, smoothstep(0.0, 0.2, t.x) * smoothstep(1.0, 0.8, t.x) * smoothstep(0.0, 0.2, t.y) * smoothstep(1.0, 0.8, t.y));
    vec2 c = (floor(q * tile) + 0.5) / tile;
    float grad = 0.55 + 0.45 * sin(c.x * 3.1 + uTime * 0.25 + c.y * 1.7);
    vec3 base = mix(hsv(uHue, 0.85, 1.0), hsv(uHue2, 0.8, 1.0), c.x) * grad;
    float d = length((c - 0.5) * vec2(asp * 0.6 / 0.5, 1.0));
    float ring = smoothstep(0.08, 0.0, abs(fract(d * 1.6 - uBeat) - 0.5) - 0.38) * uRings;
    float kick = uKick * smoothstep(0.55, 0.0, d);
    col += gap * (base * (0.35 + 0.65 * uWall) + hsv(uHue2 + 0.5, 0.6, 1.0) * ring * 0.8 + vec3(1.0, 0.95, 0.9) * kick * 0.6) * uWall * 0.95;
  }
  // board glow spilling into the haze
  vec2 bc = (bmin + bmax) * 0.5; col += hsv(uHue, 0.8, 1.0) * uWall * 0.18 * fog * exp(-length((p - bc) * vec2(0.9, 1.4)) * 2.2);
  // truss wash: four soft cones from the top, visible only through haze
  for (int i = 0; i < 4; i++){
    float fx = (uView.x + (0.2 + 0.2 * float(i)) * uView.y) * asp;   // every screen has its own four
    vec2 org = vec2(fx, 1.0);
    float sw = sin(uTime * 0.6 + float(i) * 1.7) * 0.22; float ang = -1.5708 + sw * (i % 2 == 0 ? 1.0 : -1.0);
    vec2 v = p - org; float along = dot(v, vec2(cos(ang), sin(ang))); float perp = abs(cos(ang) * v.y - sin(ang) * v.x);
    float cone = along > 0.0 ? smoothstep(0.09 + along * 0.22, 0.0, perp) * exp(-along * 0.9) : 0.0;
    col += hsv(i % 2 == 0 ? uHue : uHue2, 0.75, 1.0) * cone * uWash * 0.55 * fog;
  }
  // lasers. In front of the lit board they are dimmed: a bright beam sweeping across it made the board flash up to 5 times a
  // second, on top of the 3 that show-limit.js allows (measured 2026-12-29). With the board dark they keep their full light.
  float over = p.x > bmin.x && p.x < bmax.x && p.y > bmin.y && p.y < bmax.y ? 1.0 - uOver * smoothstep(0.0, 0.3, uWall) : 1.0;
  for (int i = 0; i < 2; i++){
    vec4 h = uHead[i], b = uHeadB[i]; if (h.w <= 0.001) continue;
    vec2 org = vec2(h.x * asp, h.y); float lit = 0.0;
    if (b.x > 0.5) lit = wedge(p, org, h.z - b.y, h.z + b.y, px, 1.0);
    else {
      int rays = int(b.z + 0.5);
      for (int k = 0; k < 3; k++){ if (k >= rays) break; float off = rays == 1 ? 0.0 : (float(k) - 1.0) * b.y; lit += ray(p, org, h.z + off, px); }
      if (abs(b.w - h.z) > 0.02 && abs(b.w - h.z) < 0.6) lit += 0.5 * wedge(p, org, b.w, h.z, px, 0.0);   // motion smear on fast moves (fill only)
    }
    float core = smoothstep(0.9, 1.6, lit);
    col += (uLaser * lit * (0.25 + fog * 1.5) + vec3(0.85, 1.0, 0.85) * core * 0.9 * (0.5 + fog)) * h.w * over;
    col += uLaser * h.w * 2.0 * exp(-length(p - org) / (6.0 * px));   // hot spot at the head
  }
#ifdef KEYS
  // your live notes: a coloured beam from the floor for each key you hold
  for (int i = 0; i < 4; i++){
    vec4 k = uKey[i]; if (k.z <= 0.001) continue;
    vec2 org = vec2(k.x * asp, 0.0); float lit = ray(p, org, k.y, px * 1.6);
    col += (hsv(k.w, 0.75, 1.0) * lit * (0.45 + fog * 1.4) + vec3(1.0) * smoothstep(0.9, 1.6, lit) * 0.6) * k.z;
    col += hsv(k.w, 0.6, 1.0) * k.z * 1.5 * exp(-length(p - org) / (14.0 * px));
  }
#endif
  // floor wash in the haze
  col += hsv(uHue, 0.8, 1.0) * uWash * 0.25 * fog * smoothstep(0.35, 0.0, uv.y);
  col = 1.0 - exp(-col * 1.15 * uDim);
  o = vec4(pow(col, vec3(0.92)), 1.0);
}`;

  // liveKeys: also prepare a second version of the picture with the live-note beams, used only while a key is lit. Without a
  // graphics card those beams cost about 30% more per picture even when none is on (measured 2026-12-25), so pages without keys skip it.
  function create(canvas, liveKeys) {
    let gl = null;
    try { gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' }); } catch (e) { gl = null; }
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const NAMES = ['uRes', 'uTime', 'uFog', 'uWall', 'uRings', 'uBeat', 'uWash', 'uHue', 'uHue2', 'uKick', 'uHead', 'uHeadB', 'uLaser', 'uView', 'uBeam', 'uDim', 'uOver', 'uKey'];
    const build = (fs) => {
      const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(prog, 0, 'a'); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      const U = {}; for (const n of NAMES) U[n] = gl.getUniformLocation(prog, n);
      return { prog, U };
    };
    let plain, withKeys;
    try { plain = build(FS); withKeys = liveKeys ? build(FS.replace('#version 300 es', '#version 300 es\n#define KEYS')) : plain; }
    catch (e) { console.warn('Show Map: WebGL stage off, using 2D:', e.message); return null; }
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    let lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    // Render size: about 1.5× the CSS size, never more than 1280 wide (sharp beam cores without melting a phone).
    // Shrinking the canvas only lowers the drawing resolution; the browser stretches it back to full size.
    // `scale` (0.35..1) comes from the page: it drops when frames run slow, so the music's clock is never starved.
    // `full` = a real show screen (the TV or a monitor): use every pixel it has, up to 4K.
    function fit(scale, full, ratio) {
      const r = canvas.getBoundingClientRect(), most = full ? Math.min(3840, Math.round(r.width * (global.devicePixelRatio || 1))) : Math.min(1280, Math.round(r.width * 1.5));
      const w = Math.max(240, most * scale | 0), h = Math.round(w / ratio);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    }
    const head = new Float32Array(8), headB = new Float32Array(8), keys = new Float32Array(16);
    return {
      get ok() { return !lost; },
      render(u) {
        if (lost) return false;
        const { prog, U } = u.keys && u.keys.length ? withKeys : plain; gl.useProgram(prog);
        fit(u.scale || 1, !!u.full, u.ratio || 16 / 9); gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(U.uRes, canvas.width, canvas.height);
        gl.uniform1f(U.uTime, u.time); gl.uniform1f(U.uFog, u.fog); gl.uniform1f(U.uWall, u.wall); gl.uniform1f(U.uRings, u.rings);
        gl.uniform1f(U.uBeat, u.beat); gl.uniform1f(U.uWash, u.wash); gl.uniform1f(U.uHue, u.hue / 360); gl.uniform1f(U.uHue2, u.hue2 / 360); gl.uniform1f(U.uKick, u.kick);
        for (let i = 0; i < 2; i++) {
          const h = u.heads[i] || { x: 0, y: 0, angle: 0, on: 0, mode: 'beam', fan: 0, rays: 1 };
          head.set([h.x, h.y, h.angle, h.on], i * 4); headB.set([h.mode === 'sheet' ? 1 : 0, h.fan, h.rays, h.prev === undefined ? h.angle : h.prev], i * 4);
        }
        for (let i = 0; i < 4; i++) { const k = (u.keys || [])[i]; keys.set(k ? [k.x, k.angle, k.on, k.hue / 360] : [0, 0, 0, 0], i * 4); }
        gl.uniform4fv(U.uKey, keys); gl.uniform2f(U.uView, u.view ? u.view.x : 0, u.view ? u.view.w : 1);
        gl.uniform1f(U.uBeam, u.full ? u.beam || 0 : 0); gl.uniform1f(U.uOver, u.over || 0); gl.uniform1f(U.uDim, u.dim === undefined ? 1 : u.dim);
        gl.uniform4fv(U.uHead, head); gl.uniform4fv(U.uHeadB, headB); gl.uniform3f(U.uLaser, u.laser[0], u.laser[1], u.laser[2]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return true;
      },
    };
  }
  global.ShowStageGL = { create };
})(window);
