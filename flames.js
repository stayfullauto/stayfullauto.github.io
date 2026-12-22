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
  const NOISE = `
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p){ return noise(p) * .55 + noise(p * 2.03 + 7.1) * .3 + noise(p * 4.1 + 3.7) * .15; }`;
  const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';

  // one step of the fire
  const sim = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { prev: { value: null }, shape: { value: shape.texture }, t: { value: 0 }, dt: { value: 0 }, shift: { value: new THREE.Vector2() }, power: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv; uniform sampler2D prev, shape; uniform float t, dt, power; uniform vec2 shift; ${NOISE}
      void main(){
        vec2 p = vUv * ${SPAN.toFixed(1)};
        float sway = fbm(p * vec2(2.3, 1.5) - vec2(0., t * 1.7)) - .5, curl = noise(p * 6.5 + vec2(t * .8, -t * 3.4)) - .5;
        vec2 v = vec2(sway * 2.6 + curl * 1.7, 1.7 + curl * .9);
        vec2 q = vUv - v * dt / ${SPAN.toFixed(1)} + shift;
        float e = .9 / ${N.toFixed(1)};
        float h = texture2D(prev, q).r * .8 + .05 * (texture2D(prev, q + vec2(e, 0)).r + texture2D(prev, q - vec2(e, 0)).r + texture2D(prev, q + vec2(0, e)).r + texture2D(prev, q - vec2(0, e)).r);
        // uneven cooling is what splits the fire into tongues
        float c = fbm(p * vec2(4.6, 1.7) - vec2(0., t * 2.3));
        h -= dt * mix(3.6, 1., power) * (.55 + 7.8 * c * c);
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

  // drawing it: heat to colour. Solid enough at the edge to read on white as well as on black
  const look = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { heat: { value: null }, t: { value: 0 } }, vertexShader: VERT,
    fragmentShader: `varying vec2 vUv; uniform sampler2D heat; uniform float t; ${NOISE}
      void main(){
        vec2 p = vUv * ${SPAN.toFixed(1)};
        vec2 w = vec2(noise(p * 9. - vec2(0., t * 5.)), noise(p * 9. + vec2(9., -t * 5.))) - .5;
        float h = texture2D(heat, vUv + w * .02).r;
        h -= .1 * noise(p * vec2(9., 5.) - vec2(0., t * 5.));
        vec3 c = mix(vec3(.03, .07, .42), vec3(.04, .24, .92), smoothstep(.06, .26, h));
        c = mix(c, vec3(.16, .56, 1.), smoothstep(.24, .5, h));
        c = mix(c, vec3(.72, .93, 1.), smoothstep(.5, .86, h));
        vec2 m = smoothstep(vec2(0.), vec2(.08), vUv) * smoothstep(vec2(0.), vec2(.08), 1. - vUv);
        gl_FragColor = vec4(c, smoothstep(.05, .15, h) * m.x * m.y);
      }`
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), look); quad.visible = false; quad.frustumCulled = false; scene.add(quad);

  // firelight on the metal: a flickering blue rim where the surface turns away
  const glow = { value: 0 };
  maskMat.onBeforeCompile = (s) => {
    s.uniforms.uGlow = glow;
    s.fragmentShader = 'uniform float uGlow;\n' + s.fragmentShader.replace('#include <opaque_fragment>',
      'float rim = pow(1. - abs(normal.z), 1.6) * (.45 + .55 * smoothstep(-.6, .7, normal.y));\noutgoingLight += vec3(.05, .3, 1.) * rim * uGlow;\n#include <opaque_fragment>');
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
      renderer.setRenderTarget(target); renderer.setClearColor(clear, alpha);
    }
    // sit just behind the mask, sized up to match the extra distance
    const back = 1.15 * s, k = (dist + back) / dist;
    quad.position.set(pos.x * k, (pos.y + LIFT * s) * k, -back); quad.scale.setScalar(SPAN * s * k);
    look.uniforms.heat.value = a.texture; look.uniforms.t.value = t; quad.visible = true;
    glow.value = lit * power * (0.62 + 0.16 * Math.sin(t * 9.1) + 0.12 * Math.sin(t * 15.7 + 1.3));
  };
}
