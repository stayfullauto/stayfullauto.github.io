/*
 * Fire for the samurai mask. A small heat field (256 x 256) follows the mask around: every frame the mask's
 * own outline feeds it, the heat rises, gets torn up by noise and cools. The result is drawn behind the mask,
 * so the flames lick around its real shape, trail when it moves and glow through the mouth.
 * They only burn in dark mode; in light mode the whole thing sits idle.
 */
export function makeFlames(THREE, renderer, scene, holder, maskMat) {
  const N = 256, SPAN = 4, LIFT = 0.55;   // field covers 4 mask-radii, set a little high to leave room for the flames
  const rt = (type) => new THREE.WebGLRenderTarget(N, N, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
  const shape = rt(THREE.UnsignedByteType); let a = rt(THREE.HalfFloatType), b = rt(THREE.HalfFloatType);
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const shapeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  // Random values come from a table, not from arithmetic: phone chips round differently, which showed up as
  // square seams between noise cells. Each texel holds a cell's four corners, so neighbours always agree.
  const M = 256, rnd = new Uint8Array(M * M), tab = new Uint8Array(M * M * 4); let seed = 20261223;
  for (let i = 0; i < M * M; i++) { seed = (seed * 16807) % 2147483647; rnd[i] = (seed >> 8) & 255; }
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
    const o = (y * M + x) * 4, x1 = (x + 1) % M, y1 = (y + 1) % M;
    tab[o] = rnd[y * M + x]; tab[o + 1] = rnd[y * M + x1]; tab[o + 2] = rnd[y1 * M + x]; tab[o + 3] = rnd[y1 * M + x1];
  }
  const table = new THREE.DataTexture(tab, M, M, THREE.RGBAFormat, THREE.UnsignedByteType);
  table.minFilter = table.magFilter = THREE.NearestFilter; table.needsUpdate = true;
  const NOISE = `
    uniform highp sampler2D table;
    float noise(vec2 p){ vec2 c = floor(p), f = p - c; f = f * f * f * (f * (f * 6. - 15.) + 10.);
      vec4 v = texelFetch(table, ivec2(c) & 255, 0);
      return mix(mix(v.r, v.g, f.x), mix(v.b, v.a, f.x), f.y); }
    float fbm(vec2 p){ return noise(p) * .6 + noise(p * 2.03 + 7.1) * .28 + noise(p * 4.1 + 3.7) * .12; }`;
  const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';

  // one step of the fire
  const sim = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { table: { value: table }, prev: { value: null }, shape: { value: shape.texture }, t: { value: 0 }, dt: { value: 0 }, shift: { value: new THREE.Vector2() }, power: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv; uniform highp sampler2D prev, shape; uniform float t, dt, power; uniform vec2 shift; ${NOISE}
      void main(){
        vec2 p = vUv * ${SPAN.toFixed(1)};
        float sway = fbm(p * vec2(2.3, 1.5) - vec2(0., t * 1.7)) - .5, curl = noise(p * 6.5 + vec2(t * .8, -t * 3.4)) - .5;
        vec2 v = vec2(sway * 2.6 + curl * 1.7, 1.7 + curl * .9);
        vec2 q = vUv - v * dt / ${SPAN.toFixed(1)} + shift;
        float e = .9 / ${N.toFixed(1)};
        float h = texture2D(prev, q).r * .8 + .05 * (texture2D(prev, q + vec2(e, 0)).r + texture2D(prev, q - vec2(e, 0)).r + texture2D(prev, q + vec2(0, e)).r + texture2D(prev, q - vec2(0, e)).r);
        // uneven cooling is what splits the fire into tongues
        float c = fbm(p * vec2(4.6, 1.7) - vec2(0., t * 2.3));
        h -= dt * mix(3.6, 1., power) * (.75 + 8.6 * c * c);
        // fed from just inside the outline, hotter towards the top, so nothing spills round the chin
        vec2 mid = vec2(.5, .5 - ${LIFT.toFixed(3)} / ${SPAN.toFixed(1)});
        float high = smoothstep(-.75, .25, (vUv.y - mid.y) * ${SPAN.toFixed(1)});
        float feed = texture2D(shape, mid + (vUv - mid) * 1.1).r * (.35 + .65 * high) * smoothstep(.25, .62, fbm(p * vec2(4., 2.4) + vec2(3., -t * 2.2)));
        h = max(h, feed * min(1., power * 1.6));
        vec2 m = smoothstep(vec2(0.), vec2(.09), vUv) * smoothstep(vec2(0.), vec2(.09), 1. - vUv);
        gl_FragColor = vec4(clamp(h, 0., 1.) * mix(.9, 1., m.x * m.y), 0., 0., 1.);
      }`
  });
  const simScene = new THREE.Scene(), simCam = new THREE.Camera();
  const simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sim); simQuad.frustumCulled = false; simScene.add(simQuad);

  // the glow: the same heat, shrunk to 64 x 64 and blurred wide in two passes
  const small = () => new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
  const g1 = small(), g2 = small();
  const blur = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: { src: { value: null }, dir: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv; uniform highp sampler2D src; uniform vec2 dir;
      void main(){ float s = 0., w = 0.; for (int i = -7; i <= 7; i++) { float x = float(i), k = exp(-x * x / 18.); s += texture2D(src, vUv + dir * x).r * k; w += k; } gl_FragColor = vec4(s / w, 0., 0., 1.); }`
  });

  // drawing it, neon style: a clean electric-blue flame with a near-white core and a soft glow around it
  const look = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, premultipliedAlpha: true,
    uniforms: { table: { value: table }, heat: { value: null }, glowMap: { value: g2.texture }, t: { value: 0 } }, vertexShader: VERT,
    fragmentShader: `varying vec2 vUv; uniform highp sampler2D heat, glowMap; uniform float t; ${NOISE}
      float at(vec2 q){ return texture2D(heat, q).r; }
      void main(){
        vec2 p = vUv * ${SPAN.toFixed(1)};
        vec2 q = vUv + (vec2(noise(p * 5. - vec2(0., t * 3.5)), noise(p * 5. + vec2(9., -t * 3.5))) - .5) * .012;
        float e = 1.1 / ${N.toFixed(1)};
        // smoothed a touch so the outline is a clean curve at any size
        float h = at(q) * .28 + .18 * (at(q + vec2(e, 0)) + at(q - vec2(e, 0)) + at(q + vec2(0, e)) + at(q - vec2(0, e)));
        // glow fades out below the cheeks, clear of the big logo
        float g = texture2D(glowMap, vUv).r * smoothstep(.2, .46, vUv.y);
        vec3 c = mix(vec3(0., .3, 1.), vec3(.04, .5, 1.), smoothstep(.12, .34, h));
        c = mix(c, vec3(.36, .8, 1.), smoothstep(.34, .6, h));
        c = mix(c, vec3(.92, .99, 1.), smoothstep(.6, .92, h));
        float body = smoothstep(.1, .15, h), halo = min(.62, g * 1.15);
        vec2 m = smoothstep(vec2(0.), vec2(.1), vUv) * smoothstep(vec2(0.), vec2(.1), 1. - vUv); float k = m.x * m.y;
        gl_FragColor = vec4(mix(vec3(0., .34, 1.) * halo, c, body), mix(halo, 1., body)) * k;
      }`
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), look); quad.visible = false; quad.frustumCulled = false; scene.add(quad);

  // firelight on the metal: a flickering blue rim where the surface turns away
  const glow = { value: 0 };
  maskMat.onBeforeCompile = (s) => {
    s.uniforms.uGlow = glow;
    s.fragmentShader = 'uniform float uGlow;\n' + s.fragmentShader.replace('#include <opaque_fragment>',
      'float rim = pow(1. - abs(normal.z), 1.6) * (.45 + .55 * smoothstep(-.6, .7, normal.y));\noutgoingLight += vec3(.02, .34, 1.) * rim * uGlow;\n#include <opaque_fragment>');
  };
  maskMat.needsUpdate = true;

  const last = new THREE.Vector3(), clear = new THREE.Color(); let t = 0, acc = 0, then = 0, lit = 0, out = 9, first = true;
  return function update(now, dist, power, on) {
    const dt = Math.min(0.05, Math.max(0, (now - (then || now)) / 1000)); then = now;
    const s = holder.scale.x, pos = holder.position; if (!s) return;
    // catches light over a second or so, dies down faster; once it's out, nothing below runs
    lit = Math.max(0, Math.min(1, lit + (on ? dt / 1.4 : -dt / 0.6)));
    out = lit > 0 ? 0 : out + dt;
    if (out > 1.2) { quad.visible = false; glow.value = 0; first = true; return; }
    acc += dt; const STEP = 1 / 60; let steps = Math.min(3, Math.floor(acc / STEP + 1e-3)); acc = Math.max(0, Math.min(STEP, acc - steps * STEP));
    if (steps) {
      const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(); renderer.getClearColor(clear);
      // the mask's outline, seen square on
      const r = SPAN / 2 * s; shapeCam.left = -r; shapeCam.right = r; shapeCam.top = r + LIFT * s; shapeCam.bottom = -r + LIFT * s;
      shapeCam.position.set(pos.x, pos.y, 20); shapeCam.updateProjectionMatrix();
      quad.visible = false; scene.overrideMaterial = white; renderer.setClearColor(0x000000, 1);
      renderer.setRenderTarget(shape); renderer.clear(); renderer.render(scene, shapeCam); scene.overrideMaterial = null;
      if (first) { renderer.setRenderTarget(a); renderer.clear(); renderer.setRenderTarget(b); renderer.clear(); last.copy(pos); first = false; }
      // when the mask moves, the fire already in the air stays behind a little
      let dx = (pos.x - last.x) / s, dy = (pos.y - last.y) / s; last.copy(pos);
      if (Math.hypot(dx, dy) > 1) dx = dy = 0;
      sim.uniforms.shift.value.set(dx, dy).multiplyScalar(0.7 / SPAN / steps);
      sim.uniforms.power.value = lit * power; sim.uniforms.dt.value = STEP;
      for (; steps > 0; steps--) {
        t += STEP; sim.uniforms.t.value = t; sim.uniforms.prev.value = a.texture;
        renderer.setRenderTarget(b); renderer.render(simScene, simCam); const x = a; a = b; b = x;
      }
      simQuad.material = blur;
      blur.uniforms.src.value = a.texture; blur.uniforms.dir.value.set(1 / 64, 0); renderer.setRenderTarget(g1); renderer.render(simScene, simCam);
      blur.uniforms.src.value = g1.texture; blur.uniforms.dir.value.set(0, 1 / 64); renderer.setRenderTarget(g2); renderer.render(simScene, simCam);
      simQuad.material = sim;
      renderer.setRenderTarget(target); renderer.setClearColor(clear, alpha);
    }
    // sit just behind the mask, sized up to match the extra distance
    const back = 1.15 * s, k = (dist + back) / dist;
    quad.position.set(pos.x * k, (pos.y + LIFT * s) * k, -back); quad.scale.setScalar(SPAN * s * k);
    look.uniforms.heat.value = a.texture; look.uniforms.t.value = t; quad.visible = true;
    glow.value = lit * power * (0.62 + 0.16 * Math.sin(t * 9.1) + 0.12 * Math.sin(t * 15.7 + 1.3));
  };
}
