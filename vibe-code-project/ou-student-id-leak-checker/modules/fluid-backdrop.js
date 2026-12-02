/**
 * Low-Lag Abyssal Fluid-Ink Backdrop Engine
 * Pure Vanilla WebGL1 (domain-warped FBM) with automatic 2D static fallback.
 *
 * Performance & Battery Safeguards:
 * - Zero third-party libraries (Three.js / OGL not required).
 * - Internal framebuffer capped at renderScale (~0.30) and max 160,000 pixels;
 *   hardware bilinear upscaling yields silky fluid currents at negligible GPU cost.
 * - Frame rate capped at 24 fps; rAF is cancelled (never skipped) on tab hide,
 *   offscreen scroll (IntersectionObserver), prefers-reduced-motion, or user pause.
 * - Low-power devices (<= 2 cores or Save-Data) render 1 crisp static frame and halt.
 */

(function initFluidBackdropModule(rootScope) {
  "use strict";

  const RENDER_SCALE = 0.36;
  const MAX_BUFFER_PIXELS = 180000;
  const FRAME_INTERVAL_MS = 1000 / 24;

  const VERTEX_SHADER_SRC = [
    "attribute vec2 aPos;",
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = aPos * 0.5 + 0.5;",
    "  gl_Position = vec4(positionFix(aPos), 0.0, 1.0);",
    "}"
  ].join("\n").replace("positionFix(aPos)", "aPos");

  // Smooth C2 quintic 2D gradient noise FBM (zero lattice blockiness, silky marble swirls).
  const FRAGMENT_SHADER_SRC = [
    "precision mediump float;",
    "varying vec2 vUv;",
    "uniform float uTime;",
    "uniform vec2 uRes;",
    "uniform vec2 uPointer;",
    "uniform float uPointerEnergy;",
    "",
    "vec2 grad2(vec2 p) {",
    "  float a = fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123) * 6.2831853;",
    "  return vec2(cos(a), sin(a));",
    "}",
    "",
    "float gnoise(vec2 p) {",
    "  vec2 i = floor(p);",
    "  vec2 f = fract(p);",
    "  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);",
    "  float a = dot(grad2(i), f);",
    "  float b = dot(grad2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));",
    "  float c = dot(grad2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));",
    "  float d = dot(grad2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));",
    "  return 0.5 + 0.5 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);",
    "}",
    "",
    "float fbm(vec2 p) {",
    "  float sum = 0.0;",
    "  float amp = 0.54;",
    "  for (int i = 0; i < 3; i++) {",
    "    sum += amp * gnoise(p);",
    "    p = mat2(0.80, -0.60, 0.60, 0.80) * p * 1.92;",
    "    amp *= 0.48;",
    "  }",
    "  return sum;",
    "}",
    "",
    "void main() {",
    "  float aspect = uRes.x / max(uRes.y, 1.0);",
    "  vec2 uv = (vUv - 0.5) * vec2(aspect, 1.0);",
    "  vec2 p = uv * 1.55;",
    "  vec2 mouseDelta = ((uPointer - 0.5) * vec2(aspect, 1.0) * 1.55) - p;",
    "  float md = dot(mouseDelta, mouseDelta);",
    "  p += mouseDelta * (0.18 * uPointerEnergy) / (1.0 + md * 2.1);",
    "",
    "  float t = uTime * 0.055;",
    "  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(3.9, -t * 0.82)));",
    "  vec2 r = vec2(",
    "    fbm(p + 2.15 * q + vec2(1.7, 7.2 - t * 0.48)),",
    "    fbm(p + 2.15 * q + vec2(6.4, 2.5 + t * 0.36))",
    "  );",
    "  float flow = fbm(p + 2.25 * r);",
    "  float veil = smoothstep(0.24, 0.84, flow * 0.68 + length(r - 0.5) * 0.65);",
    "  float sheen = pow(clamp(fbm(p + 2.7 * r + vec2(t * 0.2)), 0.0, 1.0), 2.2);",
    "",
    "  vec3 colAbyss  = vec3(0.008, 0.024, 0.062);", // #020610 deep abyss
    "  vec3 colDeep   = vec3(0.016, 0.098, 0.220);", // #041938 midnight ink
    "  vec3 colCobalt = vec3(0.000, 0.357, 0.675);", // #005BAC OU Cobalt
    "  vec3 colLumen  = vec3(0.180, 0.560, 0.910);", // #2E8FE8 luminous current
    "",
    "  vec3 color = mix(colAbyss, colDeep, smoothstep(0.22, 0.58, flow));",
    "  color = mix(color, colCobalt, smoothstep(0.38, 0.78, veil) * 0.90);",
    "  color = mix(color, colLumen, smoothstep(0.30, 0.75, sheen) * 0.62);",
    "",
    "  float vignette = 0.54 + 0.46 * smoothstep(1.38, 0.16, length(uv));",
    "  color *= vignette;",
    "  gl_FragColor = vec4(color, 1.0);",
    "}"
  ].join("\n");

  /**
   * Computes bounded low-lag buffer dimensions for a given CSS viewport size.
   * Keeps pixel count <= MAX_BUFFER_PIXELS while preserving viewport aspect ratio.
   */
  function computeBoundedDimensions(cssWidth, cssHeight, scale) {
    const safeW = Math.max(1, Number(cssWidth) || 320);
    const safeH = Math.max(1, Number(cssHeight) || 240);
    const effectiveScale = Math.min(1, Math.max(0.15, Number(scale) || RENDER_SCALE));

    let width = Math.max(120, Math.round(safeW * effectiveScale));
    let height = Math.max(90, Math.round(safeH * effectiveScale));

    const area = width * height;
    if (area > MAX_BUFFER_PIXELS) {
      const shrink = Math.sqrt(MAX_BUFFER_PIXELS / area);
      width = Math.max(120, Math.floor(width * shrink));
      height = Math.max(90, Math.floor(height * shrink));
    }
    return { width: width, height: height };
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createFluidProgram(gl) {
    const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vert || !frag) {
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      return null;
    }

    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  function drawStatic2DFallback(canvas, width, height) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return false;
    canvas.width = width;
    canvas.height = height;

    ctx.fillStyle = "#020813";
    ctx.fillRect(0, 0, width, height);

    const g1 = ctx.createRadialGradient(width * 0.34, height * 0.42, width * 0.04, width * 0.36, height * 0.45, width * 0.56);
    g1.addColorStop(0, "rgba(42, 139, 230, 0.42)");
    g1.addColorStop(0.45, "rgba(0, 91, 172, 0.30)");
    g1.addColorStop(1, "rgba(2, 8, 19, 0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width, height);

    const g2 = ctx.createRadialGradient(width * 0.72, height * 0.28, width * 0.02, width * 0.68, height * 0.32, width * 0.48);
    g2.addColorStop(0, "rgba(25, 86, 179, 0.38)");
    g2.addColorStop(0.6, "rgba(6, 31, 68, 0.24)");
    g2.addColorStop(1, "rgba(2, 8, 19, 0)");
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, width, height);

    return true;
  }

  function mountFluidBackdrop(canvas, options) {
    if (!canvas || typeof window === "undefined") {
      return null;
    }

    const opts = options || {};
    const onStateChange = typeof opts.onStateChange === "function" ? opts.onStateChange : null;

    const reducedMotionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const finePointerQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(hover: hover) and (pointer: fine)")
        : null;

    const nav = typeof navigator !== "undefined" ? navigator : null;
    const isLowPower =
      Boolean(nav && typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 2) ||
      Boolean(nav && nav.connection && nav.connection.saveData === true);

    let userPaused = Boolean(reducedMotionQuery && reducedMotionQuery.matches) || isLowPower;
    let isVisibleInViewport = true;
    let gl = null;
    let program = null;
    let vertexBuffer = null;
    let uniformLocs = null;
    let rafId = null;
    let lastDrawTime = 0;
    let shaderClock = 14.5; // Start at an organic curved swirl phase, never t=0 symmetry
    let cssWidth = window.innerWidth || 1280;
    let cssHeight = window.innerHeight || 720;

    const pointer = { x: 0.38, y: 0.44, energy: 0 };

    function initWebGL() {
      try {
        gl = canvas.getContext("webgl", {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: false,
          powerPreference: "low-power"
        });
      } catch {
        gl = null;
      }
      if (!gl) return false;

      program = createFluidProgram(gl);
      if (!program) {
        gl = null;
        return false;
      }

      const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
      vertexBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

      const posAttr = gl.getAttribLocation(program, "aPos");
      gl.useProgram(program);
      gl.enableVertexAttribArray(posAttr);
      gl.vertexAttribPointer(posAttr, 2, gl.FLOAT, false, 0, 0);

      uniformLocs = {
        uTime: gl.getUniformLocation(program, "uTime"),
        uRes: gl.getUniformLocation(program, "uRes"),
        uPointer: gl.getUniformLocation(program, "uPointer"),
        uPointerEnergy: gl.getUniformLocation(program, "uPointerEnergy")
      };

      return true;
    }

    function applySize() {
      cssWidth = Math.max(1, window.innerWidth || canvas.clientWidth || 1280);
      cssHeight = Math.max(1, window.innerHeight || canvas.clientHeight || 720);
      const dims = computeBoundedDimensions(cssWidth, cssHeight, RENDER_SCALE);

      if (gl) {
        if (canvas.width !== dims.width || canvas.height !== dims.height) {
          canvas.width = dims.width;
          canvas.height = dims.height;
        }
        gl.viewport(0, 0, canvas.width, canvas.height);
      } else {
        drawStatic2DFallback(canvas, dims.width, dims.height);
      }
    }

    function drawFrame(dtSeconds) {
      if (!gl || !program || !uniformLocs) return;
      shaderClock += dtSeconds;
      pointer.energy *= 0.92;
      gl.useProgram(program);
      gl.uniform1f(uniformLocs.uTime, shaderClock);
      gl.uniform2f(uniformLocs.uRes, canvas.width, canvas.height);
      gl.uniform2f(uniformLocs.uPointer, pointer.x, pointer.y);
      gl.uniform1f(uniformLocs.uPointerEnergy, pointer.energy);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    function shouldAnimate() {
      const reduced = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
      const hidden = typeof document !== "undefined" && document.hidden;
      return Boolean(gl && !userPaused && !reduced && !hidden && isVisibleInViewport && !isLowPower);
    }

    function stopLoop() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function tick(now) {
      rafId = window.requestAnimationFrame(tick);
      if (now - lastDrawTime < FRAME_INTERVAL_MS) {
        return;
      }
      const elapsed = lastDrawTime > 0 ? Math.min(0.1, (now - lastDrawTime) / 1000) : 0.04;
      lastDrawTime = now;
      drawFrame(elapsed);
    }

    function syncPlayback() {
      if (shouldAnimate()) {
        if (rafId === null) {
          lastDrawTime = 0;
          rafId = window.requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
      }
      if (onStateChange) {
        onStateChange({ paused: userPaused || Boolean(reducedMotionQuery && reducedMotionQuery.matches) });
      }
    }

    const hasWebGL = initWebGL();
    applySize();
    if (hasWebGL) {
      drawFrame(0);
    }
    canvas.dataset.fluidReady = "true";

    const onResize = () => {
      applySize();
      if (gl) drawFrame(0);
    };
    window.addEventListener("resize", onResize, { passive: true });

    let pointerTicking = false;
    const onPointerMove = (e) => {
      if (userPaused || (finePointerQuery && !finePointerQuery.matches) || pointerTicking) return;
      pointerTicking = true;
      window.requestAnimationFrame(() => {
        pointerTicking = false;
        pointer.x = Math.min(1, Math.max(0, e.clientX / Math.max(1, cssWidth)));
        pointer.y = Math.min(1, Math.max(0, 1 - e.clientY / Math.max(1, cssHeight)));
        pointer.energy = Math.min(1, pointer.energy + 0.35);
      });
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const onVisibilityChange = () => syncPlayback();
    document.addEventListener("visibilitychange", onVisibilityChange);

    const onMotionPrefChange = () => {
      if (reducedMotionQuery && reducedMotionQuery.matches) {
        userPaused = true;
      }
      syncPlayback();
    };
    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", onMotionPrefChange);
    }

    let io = null;
    if (typeof window.IntersectionObserver === "function") {
      io = new IntersectionObserver(
        (entries) => {
          isVisibleInViewport = Boolean(entries[0] && entries[0].isIntersecting);
          syncPlayback();
        },
        { threshold: 0 }
      );
      io.observe(canvas);
    }

    const onContextLost = (e) => {
      e.preventDefault();
      stopLoop();
    };
    const onContextRestored = () => {
      if (initWebGL()) {
        applySize();
        drawFrame(0);
        syncPlayback();
      }
    };
    canvas.addEventListener("webglcontextlost", onContextLost, false);
    canvas.addEventListener("webglcontextrestored", onContextRestored, false);

    syncPlayback();

    return {
      isPaused: () => userPaused || Boolean(reducedMotionQuery && reducedMotionQuery.matches),
      setPaused: (nextPaused) => {
        userPaused = Boolean(nextPaused);
        if (!userPaused && gl) {
          drawFrame(0);
        }
        syncPlayback();
        return userPaused;
      },
      togglePaused: () => {
        return !userPaused ? (userPaused = true, syncPlayback(), true) : (userPaused = false, syncPlayback(), false);
      },
      destroy: () => {
        stopLoop();
        window.removeEventListener("resize", onResize);
        window.removeEventListener("pointermove", onPointerMove);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (reducedMotionQuery && typeof reducedMotionQuery.removeEventListener === "function") {
          reducedMotionQuery.removeEventListener("change", onMotionPrefChange);
        }
        if (io) io.disconnect();
        canvas.removeEventListener("webglcontextlost", onContextLost);
        canvas.removeEventListener("webglcontextrestored", onContextRestored);
        if (gl) {
          if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
          if (program) gl.deleteProgram(program);
        }
      }
    };
  }

  const exported = {
    RENDER_SCALE: RENDER_SCALE,
    MAX_BUFFER_PIXELS: MAX_BUFFER_PIXELS,
    FRAME_INTERVAL_MS: FRAME_INTERVAL_MS,
    computeBoundedDimensions: computeBoundedDimensions,
    mountFluidBackdrop: mountFluidBackdrop
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else if (rootScope) {
    rootScope.OUExposureModules = rootScope.OUExposureModules || {};
    rootScope.OUExposureModules.fluidBackdrop = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
