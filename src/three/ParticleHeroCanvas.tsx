import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface ParticleHeroCanvasProps {
  /** Continuous progress 0..4 across the 5 landing story sections */
  progress: number;
  paused: boolean;
  staticMode?: boolean;
  theme?: 'dark' | 'light';
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function hasWebGLSupport(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const ok = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Generates 5 morph targets (each Float32Array of length count*3) + per-shape amber mask (0=blue, 1=amber).
 * 0: Receipt ("Every claim")
 * 1: Duplicated receipt ("Catch repeats")
 * 2: Employee-Vendor-Approver network ("See hidden links")
 * 3: Magnifying glass ("Explain every flag")
 * 4: Guardian shield ("People decide")
 */
function buildParticleShapes(count: number) {
  const pos = [
    new Float32Array(count * 3),
    new Float32Array(count * 3),
    new Float32Array(count * 3),
    new Float32Array(count * 3),
    new Float32Array(count * 3),
  ];
  const amber = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];

  // Deterministic pseudo-random helper
  let s = 1337;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Shape 0: Single Expense Receipt (serrated edges + itemized line rows)
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const u = rnd();
    const v = rnd();
    const x = (u - 0.5) * 2.5;
    const y = (v - 0.5) * 3.6;
    const z = (rnd() - 0.5) * 0.18;

    // Emphasize border and itemized receipt lines
    const isBorder = Math.abs(x) > 1.08 || Math.abs(y) > 1.62;
    const isLine = Math.abs(((y + 1.4) * 4.5) % 1 - 0.5) < 0.14 && Math.abs(x) < 0.92;
    const isTotalBar = y < -0.95 && y > -1.3 && Math.abs(x) < 0.92;
    const keep = isBorder || isLine || isTotalBar || rnd() < 0.25;

    pos[0][i3] = keep ? x : x * 0.85;
    pos[0][i3 + 1] = keep ? y + Math.sin(x * 10) * (y < -1.6 ? 0.08 : 0) : y;
    pos[0][i3 + 2] = z;
    amber[0][i] = isTotalBar && x > 0.2 ? 0.85 : 0.05;
  }

  // Shape 1: Duplicated Receipt (two offset overlapping silhouettes, overlap glows amber)
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const copy = i % 2 === 0 ? -1 : 1;
    const u = rnd();
    const v = rnd();
    const x = (u - 0.5) * 2.1 + copy * 0.58;
    const y = (v - 0.5) * 3.1 + copy * 0.24;
    const z = copy * 0.35 + (rnd() - 0.5) * 0.14;

    pos[1][i3] = x;
    pos[1][i3 + 1] = y;
    pos[1][i3 + 2] = z;

    // Overlapping center band glows amber to indicate duplicate match for review
    const inOverlap = Math.abs(x) < 0.55 && Math.abs(y) < 1.15;
    amber[1][i] = inOverlap ? 0.95 : copy === 1 ? 0.35 : 0.05;
  }

  // Shape 2: Network of Employees, Vendors & Approvers (clustered hubs + filaments)
  const hubs: Array<[number, number, number, boolean]> = [
    [-1.7, 0.9, 0.2, false],
    [-1.4, -0.8, -0.2, false],
    [0.0, 1.3, 0.1, true],
    [0.15, -0.1, 0.35, true], // suspicious shared-bank bridge
    [1.65, 0.85, -0.15, false],
    [1.5, -1.0, 0.25, true],
    [0.0, -1.4, -0.2, false],
  ];
  const edges: Array<[number, number, boolean]> = [
    [0, 2, false], [0, 3, true], [1, 3, true], [1, 6, false],
    [2, 4, false], [3, 4, true], [3, 5, true], [6, 5, false],
  ];
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    if (i < count * 0.58) {
      const h = hubs[i % hubs.length];
      const theta = rnd() * Math.PI * 2;
      const phi = Math.acos(2 * rnd() - 1);
      const r = Math.pow(rnd(), 0.5) * 0.52;
      pos[2][i3] = h[0] + r * Math.sin(phi) * Math.cos(theta);
      pos[2][i3 + 1] = h[1] + r * Math.sin(phi) * Math.sin(theta);
      pos[2][i3 + 2] = h[2] + r * Math.cos(phi);
      amber[2][i] = h[3] ? 0.92 : 0.06;
    } else {
      const e = edges[i % edges.length];
      const a = hubs[e[0]];
      const b = hubs[e[1]];
      const t = rnd();
      const jitter = 0.06;
      pos[2][i3] = a[0] + (b[0] - a[0]) * t + (rnd() - 0.5) * jitter;
      pos[2][i3 + 1] = a[1] + (b[1] - a[1]) * t + (rnd() - 0.5) * jitter;
      pos[2][i3 + 2] = a[2] + (b[2] - a[2]) * t + (rnd() - 0.5) * jitter;
      amber[2][i] = e[2] ? 0.9 : 0.1;
    }
  }

  // Shape 3: Magnifying Glass inspecting an anomaly cluster ("Explain every flag")
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    if (i < count * 0.52) {
      // Optical lens rim
      const angle = rnd() * Math.PI * 2;
      const radius = 1.25 + (rnd() - 0.5) * 0.22;
      pos[3][i3] = Math.cos(angle) * radius - 0.25;
      pos[3][i3 + 1] = Math.sin(angle) * radius + 0.35;
      pos[3][i3 + 2] = (rnd() - 0.5) * 0.22;
      amber[3][i] = 0.08;
    } else if (i < count * 0.78) {
      // Handle extending down-right
      const t = rnd();
      const thick = (rnd() - 0.5) * 0.24;
      pos[3][i3] = 0.65 + t * 1.45 + thick;
      pos[3][i3 + 1] = -0.55 - t * 1.45 - thick * 0.4;
      pos[3][i3 + 2] = (rnd() - 0.5) * 0.2;
      amber[3][i] = 0.15;
    } else {
      // Highlighted evidence cluster inside lens
      const angle = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * 0.78;
      pos[3][i3] = Math.cos(angle) * r - 0.25;
      pos[3][i3 + 1] = Math.sin(angle) * r + 0.35;
      pos[3][i3 + 2] = (rnd() - 0.5) * 0.3;
      amber[3][i] = 0.95;
    }
  }

  // Shape 4: Guardian Shield ("People decide")
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const u = (rnd() - 0.5) * 2; // -1..1
    const v = rnd(); // 0 (bottom) .. 1 (top)
    // Shield profile: wide top, tapering smoothly to bottom point
    const halfWidth = v > 0.5 ? 1.55 - (v - 0.5) * 0.2 : 1.55 * Math.pow(v / 0.5, 0.72);
    const x = u * halfWidth;
    const y = (v - 0.48) * 3.5 + (v > 0.85 ? -Math.abs(u) * 0.25 : 0);
    const z = (1 - Math.abs(u)) * 0.42 + (rnd() - 0.5) * 0.12;

    const isRim = Math.abs(Math.abs(u) - 1) < 0.12 || v > 0.9 || v < 0.08;
    const isInnerCore = Math.abs(x) < 0.45 && Math.abs(y) < 0.55;
    pos[4][i3] = x;
    pos[4][i3 + 1] = y;
    pos[4][i3 + 2] = z;
    amber[4][i] = isInnerCore ? 0.88 : isRim ? 0.22 : 0.06;
  }

  return { pos, amber };
}

export default function ParticleHeroCanvas({
  progress,
  paused,
  staticMode = false,
  theme = 'dark',
}: ParticleHeroCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef(progress);
  const pausedRef = useRef(paused);
  const themeRef = useRef(theme);
  const [webglReady, setWebglReady] = useState(true);

  progressRef.current = progress;
  pausedRef.current = paused;
  themeRef.current = theme;

  useEffect(() => {
    if (!hasWebGLSupport()) {
      setWebglReady(false);
      return;
    }
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const isNarrow = window.innerWidth < 768;
    const count = isNarrow ? 3400 : 8400;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, container.clientWidth / Math.max(1, container.clientHeight), 0.1, 100);
    camera.position.set(0, 0, 6.2);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    container.appendChild(renderer.domElement);

    const shapes = buildParticleShapes(count);

    // Background ambient starfield specks
    const starCount = isNarrow ? 250 : 600;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 18;
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 12;
      starPos[i * 3 + 2] = -2 - Math.random() * 8;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.035,
      color: theme === 'dark' ? 0x94a3b8 : 0x64748b,
      transparent: true,
      opacity: theme === 'dark' ? 0.35 : 0.25,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    const geometry = new THREE.BufferGeometry();
    // Base position buffer updated smoothly between shapes on CPU or dual-attribute shader
    const currentPositions = new Float32Array(shapes.pos[0]);
    const currentAmber = new Float32Array(shapes.amber[0]);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) seeds[i] = Math.random();

    geometry.setAttribute('position', new THREE.BufferAttribute(currentPositions, 3));
    geometry.setAttribute('aAmber', new THREE.BufferAttribute(currentAmber, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: theme === 'dark' ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2) },
        uBlueColor: { value: new THREE.Color(theme === 'dark' ? '#38BDF8' : '#0284C7') },
        uAmberColor: { value: new THREE.Color(theme === 'dark' ? '#F59E0B' : '#D97706') },
      },
      vertexShader: `
        attribute float aAmber;
        attribute float aSeed;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vAmber;
        varying float vAlpha;

        void main() {
          vAmber = aAmber;
          vec3 p = position;
          float drift = sin(uTime * 0.9 + aSeed * 6.2831) * 0.04;
          p.x += drift;
          p.y += cos(uTime * 0.75 + aSeed * 6.2831) * 0.035;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (24.0 + aSeed * 18.0) * uPixelRatio / max(1.0, -mv.z);
          vAlpha = 0.65 + 0.35 * sin(uTime * 1.1 + aSeed * 12.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uBlueColor;
        uniform vec3 uAmberColor;
        varying float vAmber;
        varying float vAlpha;

        void main() {
          float dist = length(gl_PointCoord - vec2(0.5));
          if (dist > 0.5) discard;
          float glow = smoothstep(0.5, 0.05, dist);
          vec3 col = mix(uBlueColor, uAmberColor, clamp(vAmber, 0.0, 1.0));
          gl_FragColor = vec4(col, glow * vAlpha * 0.92);
        }
      `,
    });

    const points = new THREE.Points(geometry, material);
    points.position.x = isNarrow ? 0 : 1.15;
    scene.add(points);

    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      pointerX = (e.clientX / window.innerWidth - 0.5) * 0.35;
      pointerY = (e.clientY / window.innerHeight - 0.5) * 0.25;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglReady(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let isVisible = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        isVisible = entry.isIntersecting;
      },
      { threshold: 0.02 }
    );
    observer.observe(container);

    let frameId = 0;
    let smoothedProgress = progressRef.current;
    let lastTime = performance.now();
    let elapsed = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function renderFrame(now: number) {
      if (disposed) return;
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const isPaused = pausedRef.current || staticMode;
      if (!isPaused) elapsed += dt;

      // Update colors if theme changes
      const isDark = themeRef.current === 'dark';
      material.uniforms.uBlueColor.value.set(isDark ? '#38BDF8' : '#0284C7');
      material.uniforms.uAmberColor.value.set(isDark ? '#F59E0B' : '#D97706');
      starMat.color.set(isDark ? 0x94a3b8 : 0x64748b);
      material.uniforms.uTime.value = elapsed;

      // Exponentially damp morph progress toward scroll section
      const targetP = Math.max(0, Math.min(4, progressRef.current));
      smoothedProgress += (targetP - smoothedProgress) * Math.min(1, dt * 6);

      const idxA = Math.min(4, Math.floor(smoothedProgress));
      const idxB = Math.min(4, idxA + 1);
      const frac = smoothedProgress - idxA;

      const posA = shapes.pos[idxA];
      const posB = shapes.pos[idxB];
      const ambA = shapes.amber[idxA];
      const ambB = shapes.amber[idxB];

      const posAttr = geometry.attributes.position as THREE.BufferAttribute;
      const ambAttr = geometry.attributes.aAmber as THREE.BufferAttribute;
      const pArr = posAttr.array as Float32Array;
      const aArr = ambAttr.array as Float32Array;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        pArr[i3] = posA[i3] + (posB[i3] - posA[i3]) * frac;
        pArr[i3 + 1] = posA[i3 + 1] + (posB[i3 + 1] - posA[i3 + 1]) * frac;
        pArr[i3 + 2] = posA[i3 + 2] + (posB[i3 + 2] - posA[i3 + 2]) * frac;
        aArr[i] = ambA[i] + (ambB[i] - ambA[i]) * frac;
      }
      posAttr.needsUpdate = true;
      ambAttr.needsUpdate = true;

      if (!isPaused) {
        points.rotation.y += (pointerX - points.rotation.y + Math.sin(elapsed * 0.35) * 0.12) * Math.min(1, dt * 4);
        points.rotation.x += (-pointerY - points.rotation.x) * Math.min(1, dt * 4);
        stars.rotation.y = elapsed * 0.015;
      }

      if (isVisible) {
        renderer.render(scene, camera);
      }

      if (staticMode) return; // Render one static frame when staticMode is set

      if (isSoftwareGl) {
        afterDraw(() => renderFrame(performance.now()));
      } else {
        frameId = requestAnimationFrame(renderFrame);
      }
    }

    if (staticMode) {
      renderFrame(performance.now());
    } else if (isSoftwareGl) {
      afterDraw(() => renderFrame(performance.now()));
    } else {
      frameId = requestAnimationFrame(renderFrame);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      geometry.dispose();
      material.dispose();
      starGeo.dispose();
      starMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [staticMode]);

  if (!webglReady) {
    // Graceful non-WebGL static vector fallback
    return (
      <div className="w-full h-full flex items-center justify-center p-8" role="img" aria-label="Particle illustration fallback">
        <svg viewBox="0 0 360 360" className="w-72 h-72 opacity-80">
          <defs>
            <radialGradient id="fgFallbackGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#050914" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="180" cy="180" r="160" fill="url(#fgFallbackGlow)" />
          <path
            d="M180 56 L276 96 V174 C276 238 234 288 180 308 C126 288 84 238 84 174 V96 Z"
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2.5"
            strokeDasharray="4 6"
          />
          <circle cx="180" cy="176" r="46" fill="none" stroke="#F59E0B" strokeWidth="2.5" strokeDasharray="3 5" />
        </svg>
      </div>
    );
  }

  return <div ref={mountRef} className="w-full h-full" aria-hidden="true" />;
}
