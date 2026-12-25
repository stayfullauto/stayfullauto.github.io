/*
 * Real fire for the samurai mask: a small fluid simulation. The mask's own outline gives off hot gas; the heat
 * makes it rise, the air around it is pushed aside and drawn back in, and that swirl tears the flame into wisps.
 * Thin flame is see-through deep blue, dense flame burns towards white. It sits behind the mask, follows it down
 * the page and trails when it moves.
 * It only burns in dark mode; in light mode the whole thing sits idle.
 */
export function makeFlames(THREE, renderer, scene, holder, maskMat) {
  const V = 128, H = 512, SPAN = 4, LIFT = 0.55, SOLVE = 14;   // air grid, flame grid, field size in mask-radii, raised a little to leave room above
  const rt = (n, type = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(n, n, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
  const pair = (n) => ({ a: rt(n), b: rt(n), swap() { const x = this.a; this.a = this.b; this.b = x; } });
  const shape = rt(256, THREE.UnsignedByteType), vel = pair(V), prs = pair(V), heat = pair(H), div = rt(V), g1 = rt(64), g2 = rt(64);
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

  // ---- the simulation, one small shader per step ----
  const S = SPAN.toFixed(1), PX = `vec2(${(1 / V).toFixed(7)}, 0.)`, PY = `vec2(0., ${(1 / V).toFixed(7)})`;
  const T = { table: { value: table }, t: { value: 0 }, dt: { value: 1 / 60 }, shift: { value: new THREE.Vector2() }, power: { value: 0 } };
  const pass = (tex, body) => new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    uniforms: Object.assign({}, T, Object.fromEntries(tex.map((n) => [n, { value: null }]))),
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv; uniform float t, dt, power; uniform vec2 shift; ${tex.map((n) => 'uniform highp sampler2D ' + n + ';').join(' ')} ${NOISE} ${body}`
  });
  // the air: carried along by itself, lifted by heat, stirred by small gusts
  const pAir = pass(['uVel', 'uHeat'], `
    float spin(vec2 p){ return texture2D(uVel, p + ${PX}).y - texture2D(uVel, p - ${PX}).y - texture2D(uVel, p + ${PY}).x + texture2D(uVel, p - ${PY}).x; }
    void main(){
      vec2 v0 = texture2D(uVel, vUv).xy, q = vUv - v0 * dt / ${S} + shift, v = texture2D(uVel, q).xy;
      float h = texture2D(uHeat, q).r; vec2 p = vUv * ${S};
      v.y += dt * (h * 6.5 + (1.9 - v.y) * 4.);          // heat lifts it, on top of a steady draught
      // keep the little whirls alive
      float w = spin(vUv); vec2 n = vec2(abs(spin(vUv + ${PY})) - abs(spin(vUv - ${PY})), abs(spin(vUv - ${PX})) - abs(spin(vUv + ${PX})));
      v += dt * 9. * w * n / (length(n) + 1e-3);
      vec2 g = vec2(noise(p * 4.6 + vec2(0., -t * 3.4)) - .5, noise(p * 4.6 + vec2(17., -t * 3.4)) - .5) + .8 * vec2(noise(p * 8. + vec2(5., -t * 4.2)) - .5, noise(p * 8. + vec2(31., -t * 4.2)) - .5);
      v += dt * g * (5. + 17. * min(h, 1.));
      v *= exp(-dt * vec2(5. + 3. * (1. - min(h * 2., 1.)), .4));   // cold air soon stops swirling
      vec2 m = smoothstep(vec2(0.), vec2(.06), vUv) * smoothstep(vec2(0.), vec2(.06), 1. - vUv);
      gl_FragColor = vec4(clamp(v * m.x * m.y, -6., 6.), 0., 1.);
    }`);
  // make it behave like a real gas: find where it's piling up, and push it out sideways
  const pDiv = pass(['uVel'], `void main(){ gl_FragColor = vec4(.5 * (texture2D(uVel, vUv + ${PX}).x - texture2D(uVel, vUv - ${PX}).x + texture2D(uVel, vUv + ${PY}).y - texture2D(uVel, vUv - ${PY}).y), 0., 0., 1.); }`);
  const pPrs = pass(['uPrs', 'uDiv'], `void main(){ gl_FragColor = vec4(.25 * (texture2D(uPrs, vUv + ${PX}).r + texture2D(uPrs, vUv - ${PX}).r + texture2D(uPrs, vUv + ${PY}).r + texture2D(uPrs, vUv - ${PY}).r - texture2D(uDiv, vUv).r), 0., 0., 1.); }`);
  const pFix = pass(['uVel', 'uPrs'], `void main(){ vec2 v = texture2D(uVel, vUv).xy - .26 * vec2(texture2D(uPrs, vUv + ${PX}).r - texture2D(uPrs, vUv - ${PX}).r, texture2D(uPrs, vUv + ${PY}).r - texture2D(uPrs, vUv - ${PY}).r); gl_FragColor = vec4(v, 0., 1.); }`);
  // the flame: carried by the air, burning out as it goes, fed by the mask
  const pHeat = pass(['uVel', 'uHeat', 'uShape'], `
    void main(){
      vec2 v = texture2D(uVel, vUv).xy, mid = vUv - .5 * v * dt / ${S};
      vec2 q = vUv - texture2D(uVel, mid).xy * dt / ${S} + shift; vec2 p = vUv * ${S};
      float h = texture2D(uHeat, q).r;
      h = h * exp(-dt * mix(3.2, 1.7, power)) - dt * mix(1.5, .62, power) * (.3 + 4. * pow(noise(p * vec2(5., 1.5) - vec2(0., t * 2.6)), 2.));
      vec2 c = vec2(.5, .5 - ${(LIFT / SPAN).toFixed(4)});
      float high = smoothstep(-.75, .3, (vUv.y - c.y) * ${S});
      float src = texture2D(uShape, c + (vUv - c) * 1.12).r;
      float n = noise(p * vec2(6., 2.6) + vec2(3., -t * 2.8)) * .55 + noise(p * vec2(14., 6.) + vec2(9., -t * 5.)) * .45;
      h += dt * src * (.25 + .75 * high) * smoothstep(.22, .66, n) * 17. * smoothstep(0., .6, power);
      vec2 m = smoothstep(vec2(0.), vec2(.05), vUv) * smoothstep(vec2(0.), vec2(.05), 1. - vUv);
      gl_FragColor = vec4(clamp(h, 0., 1.6) * mix(.9, 1., m.x * m.y), 0., 0., 1.);
    }`);
  const pBlur = pass(['uSrc'], `void main(){ float s = 0., w = 0.; for (int i = -7; i <= 7; i++) { float x = float(i), k = exp(-x * x / 18.); s += texture2D(uSrc, vUv + shift * x).r * k; w += k; } gl_FragColor = vec4(s / w, 0., 0., 1.); }`);
  pBlur.uniforms.shift = { value: new THREE.Vector2() };
  const simScene = new THREE.Scene(), simCam = new THREE.Camera();
  const simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pAir); simQuad.frustumCulled = false; simScene.add(simQuad);
  function run(mat, to, tex) { for (const n in tex) mat.uniforms[n].value = tex[n].texture; simQuad.material = mat; renderer.setRenderTarget(to); renderer.render(simScene, simCam); }

  // ---- drawing it: light given off by hot gas, so it adds to what's behind it and thins out to nothing ----
  const look = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, premultipliedAlpha: true,
    uniforms: { heat: { value: null }, glowMap: { value: g2.texture } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 vUv; uniform highp sampler2D heat, glowMap;
      void main(){
        float e = ${(0.8 / H).toFixed(7)};
        float h = texture2D(heat, vUv).r * .4 + .15 * (texture2D(heat, vUv + vec2(e, 0.)).r + texture2D(heat, vUv - vec2(e, 0.)).r + texture2D(heat, vUv + vec2(0., e)).r + texture2D(heat, vUv - vec2(0., e)).r);
        // glow fades out below the cheeks, clear of the big logo
        float g = texture2D(glowMap, vUv).r * smoothstep(.2, .46, vUv.y);
        float d = h * h * (.4 + .75 * h * h);
        vec3 c = 1. - exp(-(vec3(.32, 1.5, 6.2) * d + vec3(0., .09, .42) * g));
        vec2 m = smoothstep(vec2(0.), vec2(.1), vUv) * smoothstep(vec2(0.), vec2(.1), 1. - vUv);
        gl_FragColor = vec4(c, clamp(max(c.g, c.b * .55), 0., 1.)) * m.x * m.y;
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
    acc += dt; const STEP = 1 / 60; let steps = Math.min(2, Math.floor(acc / STEP + 1e-3)); acc = Math.max(0, Math.min(STEP, acc - steps * STEP));
    if (steps) {
      const target = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(); renderer.getClearColor(clear);
      // the mask's outline, seen square on
      const r = SPAN / 2 * s; shapeCam.left = -r; shapeCam.right = r; shapeCam.top = r + LIFT * s; shapeCam.bottom = -r + LIFT * s;
      shapeCam.position.set(pos.x, pos.y, 20); shapeCam.updateProjectionMatrix();
      quad.visible = false; scene.overrideMaterial = white; renderer.setClearColor(0x000000, 1);
      renderer.setRenderTarget(shape); renderer.clear(); renderer.render(scene, shapeCam); scene.overrideMaterial = null;
      if (first) { [vel, prs, heat].forEach((f) => [f.a, f.b].forEach((x) => { renderer.setRenderTarget(x); renderer.clear(); })); last.copy(pos); first = false; }
      // when the mask moves, the fire already in the air stays behind a little
      let dx = (pos.x - last.x) / s, dy = (pos.y - last.y) / s; last.copy(pos);
      if (Math.hypot(dx, dy) > 1) dx = dy = 0;
      T.shift.value.set(dx, dy).multiplyScalar(0.7 / SPAN / steps); T.power.value = lit * power;
      for (; steps > 0; steps--) {
        t += STEP; T.t.value = t;
        run(pAir, vel.b, { uVel: vel.a, uHeat: heat.a }); vel.swap();
        run(pDiv, div, { uVel: vel.a });
        for (let i = 0; i < SOLVE; i++) { run(pPrs, prs.b, { uPrs: prs.a, uDiv: div }); prs.swap(); }
        run(pFix, vel.b, { uVel: vel.a, uPrs: prs.a }); vel.swap();
        run(pHeat, heat.b, { uVel: vel.a, uHeat: heat.a, uShape: shape }); heat.swap();
      }
      pBlur.uniforms.shift.value.set(1 / 64, 0); run(pBlur, g1, { uSrc: heat.a });
      pBlur.uniforms.shift.value.set(0, 1 / 64); run(pBlur, g2, { uSrc: g1 });
      renderer.setRenderTarget(target); renderer.setClearColor(clear, alpha);
    }
    // sit just behind the mask, sized up to match the extra distance
    const back = 1.15 * s, k = (dist + back) / dist;
    quad.position.set(pos.x * k, (pos.y + LIFT * s) * k, -back); quad.scale.setScalar(SPAN * s * k);
    look.uniforms.heat.value = heat.a.texture; quad.visible = true;
    glow.value = lit * power * (0.62 + 0.16 * Math.sin(t * 9.1) + 0.12 * Math.sin(t * 15.7 + 1.3));
  };
}
