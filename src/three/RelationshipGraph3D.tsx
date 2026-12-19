import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export interface GraphNode {
  id: string;
  label: string;
  type: 'employee' | 'vendor' | 'approver';
  riskScore: number;
  band: string;
  meta: string;
}

export interface GraphLink {
  source: string;
  target: string;
  kind: 'submitted_to' | 'approved_by' | 'shared_bank';
  riskScore: number;
  amount: number;
  claimNumber: string;
}

function detectSoftwareWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export default function RelationshipGraph3D({
  nodes,
  links,
  selectedNodeId,
  onSelectNode,
  theme = 'dark',
}: {
  nodes: GraphNode[];
  links: GraphLink[];
  selectedNodeId: string | null;
  onSelectNode: (node: GraphNode | null) => void;
  theme?: 'dark' | 'light';
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectNode);
  onSelectRef.current = onSelectNode;
  const [webglError, setWebglError] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      const isSoft = detectSoftwareWebGL();
      renderer = new THREE.WebGLRenderer({ antialias: !isSoft, alpha: true, powerPreference: 'high-performance' });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(isSoft ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    } catch {
      setWebglError(true);
      return;
    }

    const isSoft = detectSoftwareWebGL();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, container.clientWidth / Math.max(1, container.clientHeight), 0.1, 400);
    camera.position.set(0, 6, 26);

    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoft;
    controls.dampingFactor = 0.06;
    controls.minDistance = 6;
    controls.maxDistance = 80;

    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(12, 18, 14);
    scene.add(dir);

    // Deterministic radial-layered 3D layout by entity type (employees left/inner, vendors right/outer, approvers upper)
    const posMap = new Map<string, THREE.Vector3>();
    const counts = { employee: 0, vendor: 0, approver: 0 };
    nodes.forEach((n, idx) => {
      const k = counts[n.type]++;
      const angle = (k * 2.39996) % (Math.PI * 2);
      const radius = 3.5 + Math.sqrt(k + 1) * 1.6;
      const yOffset = n.type === 'approver' ? 5.5 : n.type === 'vendor' ? -3.2 : 0.8;
      const xOffset = n.type === 'vendor' ? 4.5 : n.type === 'employee' ? -4.5 : 0;
      posMap.set(
        n.id,
        new THREE.Vector3(
          Math.cos(angle) * radius * 0.7 + xOffset,
          yOffset + Math.sin(idx * 1.3) * 1.8,
          Math.sin(angle) * radius * 0.7
        )
      );
    });

    // Draw edges using LineSegments (1 draw call for standard links, 1 for shared-bank links)
    const normalPositions: number[] = [];
    const amberPositions: number[] = [];

    for (const l of links) {
      const a = posMap.get(l.source);
      const b = posMap.get(l.target);
      if (!a || !b) continue;
      const arr = l.kind === 'shared_bank' || l.riskScore >= 70 ? amberPositions : normalPositions;
      arr.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }

    const normalLineGeo = new THREE.BufferGeometry();
    normalLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(normalPositions, 3));
    const normalLineMat = new THREE.LineBasicMaterial({
      color: theme === 'dark' ? 0x38bdf8 : 0x0284c7,
      transparent: true,
      opacity: 0.28,
    });
    scene.add(new THREE.LineSegments(normalLineGeo, normalLineMat));

    const amberLineGeo = new THREE.BufferGeometry();
    amberLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(amberPositions, 3));
    const amberLineMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.65,
    });
    scene.add(new THREE.LineSegments(amberLineGeo, amberLineMat));

    // Draw clickable node meshes
    const sphereGeo = new THREE.SphereGeometry(0.42, 16, 16);
    const boxGeo = new THREE.BoxGeometry(0.68, 0.68, 0.68);
    const octGeo = new THREE.OctahedronGeometry(0.52, 0);
    const nodeMeshes: THREE.Mesh[] = [];
    const mats: THREE.Material[] = [];

    for (const n of nodes) {
      const isAmber = n.riskScore >= 70;
      const isSelected = n.id === selectedNodeId;
      const baseHex = isAmber ? 0xf59e0b : 0x38bdf8;
      const mat = new THREE.MeshStandardMaterial({
        color: isSelected ? 0xffffff : baseHex,
        emissive: baseHex,
        emissiveIntensity: isSelected ? 0.9 : isAmber ? 0.55 : 0.25,
        roughness: 0.3,
        metalness: 0.2,
      });
      mats.push(mat);

      const geom = n.type === 'vendor' ? boxGeo : n.type === 'approver' ? octGeo : sphereGeo;
      const mesh = new THREE.Mesh(geom, mat);
      const p = posMap.get(n.id)!;
      mesh.position.copy(p);
      mesh.scale.setScalar(isSelected ? 1.45 : isAmber ? 1.15 : 0.9);
      mesh.userData.node = n;
      scene.add(mesh);
      nodeMeshes.push(mesh);
    }

    let renderBusy = false;
    let renderDirty = false;
    let frameId = 0;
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

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoft) afterDraw(done);
        else done();
      });
    }

    requestRender();
    controls.addEventListener('change', requestRender);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(nodeMeshes, false);
      if (hits.length > 0) {
        const node = hits[0].object.userData.node as GraphNode;
        onSelectRef.current(node);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
      requestRender();
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      controls.dispose();
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      sphereGeo.dispose();
      boxGeo.dispose();
      octGeo.dispose();
      normalLineGeo.dispose();
      normalLineMat.dispose();
      amberLineGeo.dispose();
      amberLineMat.dispose();
      mats.forEach((m) => m.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [nodes, links, selectedNodeId, theme]);

  if (webglError) {
    return (
      <div className="w-full h-full flex items-center justify-center p-6 text-sm text-slate-500">
        WebGL is unavailable in this browser context. Switch to Table View above to inspect all entity links.
      </div>
    );
  }

  return <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />;
}
