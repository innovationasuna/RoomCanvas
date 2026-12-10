import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createEnvironmentLighting} from '../editor/environment-lighting.mjs';
import {createDimensionGuides, disposeObjectTree} from '../editor/object-dimensions.mjs';
import {placementMatrix} from '../editor/object-import.mjs';
import {Materializer, prefetch, sampleSurface} from '../replay/materialize.mjs';
import {disposeModel} from '../replay/resources.mjs';

const FORMATION = {appear: [-.5, .8], wire: [2.7, 5.2], solid: [3.65, 6.15]};
const triple = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

// Cluster the original triangles into a readable wire shell. A published scan
// can have hundreds of thousands of triangles, many smaller than a screen pixel.
function wireShell(mesh, box) {
  const {index, attributes: {position}} = mesh.geometry, corners = index?.count ?? position.count;
  if (corners <= 3600) return mesh.geometry;
  const v = new THREE.Vector3(), cellSize = Math.max(...box.getSize(v).toArray()) / 16;
  const cells = new Map(), sums = [], counts = [], cluster = new Uint32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).sub(box.min).divideScalar(cellSize).floor();
    const key = v.x + 32 * (v.y + 32 * v.z);
    let id = cells.get(key);
    if (id === undefined) {
      id = counts.length;
      cells.set(key, id);
      counts.push(0);
      sums.push(0, 0, 0);
    }
    cluster[i] = id;
    counts[id]++;
    sums[id * 3] += position.getX(i);
    sums[id * 3 + 1] += position.getY(i);
    sums[id * 3 + 2] += position.getZ(i);
  }
  for (let i = 0; i < sums.length; i++) sums[i] /= counts[Math.floor(i / 3)];
  const triangles = [], seen = new Set(), n = counts.length;
  for (let i = 0; i < corners; i += 3) {
    const a = cluster[index ? index.getX(i) : i], b = cluster[index ? index.getX(i + 1) : i + 1];
    const c = cluster[index ? index.getX(i + 2) : i + 2];
    if (a === b || b === c || c === a) continue;
    const min = Math.min(a, b, c), max = Math.max(a, b, c);
    const key = (min * n + (a + b + c - min - max)) * n + max;
    if (seen.has(key)) continue;
    seen.add(key);
    triangles.push(a, b, c);
  }
  if (!triangles.length) return mesh.geometry;
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(sums, 3));
  shell.setIndex(triangles);
  return shell;
}

// Pair nearby height bands and angles. The depth observations have no vertex IDs
// in the published GLB; this correspondence is a visualization of convergence.
function angularOrder(points, center, height) {
  const keys = Array.from({length: points.length / 3}, (_, i) => {
    const k = i * 3, band = Math.floor((points[k + 1] - center.y) * 16 / height);
    return band * 8 + Math.atan2(points[k + 2] - center.z, points[k] - center.x);
  });
  return keys.map((_, i) => i).sort((a, b) => keys[a] - keys[b]);
}

function formationCloud(shape, box, scan) {
  const meshes = [];
  shape.traverse(node => {if (node.isMesh && node.geometry.attributes.position) meshes.push(node);});
  const scanPositions = [], scanColors = [], color = new THREE.Color();
  if (Array.isArray(scan?.positions)) {
    const stride = Math.max(1, Math.ceil(scan.positions.length / 9000));
    for (let i = 0; i < scan.positions.length; i += stride) {
      const p = scan.positions[i];
      if (!triple(p)) continue;
      scanPositions.push(...p);
      scanColors.push(scan.colors?.[i]);
    }
  }
  const {points, colors} = sampleSurface(meshes, scanColors.length || 6500);
  const start = new Float32Array(points.length), tint = colors.slice();
  const center = box.getCenter(new THREE.Vector3()), height = Math.max(.001, box.max.y - box.min.y);
  if (scanColors.length) {
    const from = angularOrder(scanPositions, center, height), to = angularOrder(points, center, height);
    for (let rank = 0; rank < to.length; rank++) {
      const src = from[rank], dst = to[rank] * 3;
      for (let j = 0; j < 3; j++) start[dst + j] = scanPositions[src * 3 + j];
      const rgb = scanColors[src];
      if (triple(rgb)) color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).toArray(tint, dst);
    }
  } else {
    const v = new THREE.Vector3();
    for (let k = 0; k < points.length; k += 3) {
      v.fromArray(points, k).sub(center).multiplyScalar(1.18 + Math.random() * .24).add(center).toArray(start, k);
    }
  }
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(start.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  const rgb = new THREE.BufferAttribute(tint.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', rgb);
  let previous = 0;
  return {
    geometry,
    advance(seconds) {
      const progress = THREE.MathUtils.smoothstep(seconds, .65, 2.75);
      if (progress === previous) return;
      previous = progress;
      for (let k = 0; k < points.length; k++) {
        position.array[k] = THREE.MathUtils.lerp(start[k], points[k], progress);
        rgb.array[k] = THREE.MathUtils.lerp(tint[k], colors[k], progress);
      }
      position.needsUpdate = rgb.needsUpdate = true;
    },
  };
}

export async function createViewer(host, {url, asset, name, signal}) {
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error('本地模型文件读取失败');
  const bytes = await response.arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(bytes, new URL('.', response.url).href);
  const scene = new THREE.Scene(), shape = new THREE.Group();
  shape.add(gltf.scene);
  scene.add(shape);
  let renderer, controls, environment, resize, materializer, cloud, raf = 0, disposed = false;
  const shells = new Map();
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    resize?.disconnect();
    controls?.dispose();
    materializer?.dispose();
    cloud?.geometry.dispose();
    for (const [mesh, shell] of shells) if (mesh.geometry !== shell) shell.dispose();
    shells.clear();
    environment?.dispose();
    disposeModel(shape);
    disposeObjectTree(scene);
    if (renderer) {
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    }
  }
  try {
    signal.throwIfAborted();
    const base = asset?.base;
    if (base) {
      const unitScale = 1 / Math.max(...Object.values(base.lengths));
      shape.applyMatrix4(new THREE.Matrix4().fromArray(placementMatrix(base, unitScale)));
    } else {
      const bounds = new THREE.Box3().setFromObject(shape);
      const center = bounds.getCenter(new THREE.Vector3());
      const scale = 1 / Math.max(...bounds.getSize(new THREE.Vector3()).toArray());
      shape.scale.setScalar(scale);
      shape.position.set(-center.x, -bounds.min.y, -center.z).multiplyScalar(scale);
    }
    const box = new THREE.Box3().setFromObject(shape);
    if (box.isEmpty() || !Number.isFinite(box.max.y)) throw new Error('模型没有可预览的几何数据');
    renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.localClippingEnabled = true;
    renderer.domElement.setAttribute('aria-label', name + ' 模型，可拖动旋转、滚轮缩放');
    host.replaceChildren(renderer.domElement);
    environment = createEnvironmentLighting(renderer, scene, {intensity: .65});
    scene.add(new THREE.HemisphereLight(0xffffff, 0xc1af91, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(3, 5, 4);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(35, 1, .008, 100);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.minDistance = .45;
    controls.maxDistance = 6;
    controls.target.copy(box.getCenter(new THREE.Vector3()));
    camera.position.copy(controls.target).add(new THREE.Vector3(.65, .29, 1.92));
    controls.update();
    const guides = createDimensionGuides(THREE, box);
    const outline = new THREE.Box3Helper(box, 0x896f48);
    scene.add(guides.root, outline);
    shape.traverse(node => {
      if (node.isMesh && !node.geometry.attributes.normal) node.geometry.computeVertexNormals();
    });
    await prefetch(shape, {signal});
    signal.throwIfAborted();
    materializer = new Materializer(scene, {wire: 0x3dacf5});
    const previewGeometry = mesh => {
      if (!shells.has(mesh)) shells.set(mesh, wireShell(mesh, box));
      return shells.get(mesh);
    };
    const draw = () => {if (!host.hidden && !signal.aborted) renderer.render(scene, camera);};
    controls.addEventListener('change', draw);
    function fit() {
      if (!host.clientWidth || !host.clientHeight) return;
      renderer.setSize(host.clientWidth, host.clientHeight, false);
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      draw();
    }
    resize = new ResizeObserver(fit);
    resize.observe(host);
    let view, playback;
    function stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      playback = null;
      materializer.finish(shape);
    }
    function frame(now) {
      raf = 0;
      if (!playback || disposed || signal.aborted) return;
      const dt = Math.max(0, (now - playback.last) / 1000) * playback.speed;
      playback.last = now;
      playback.elapsed += dt;
      cloud?.advance(playback.elapsed);
      materializer.update(dt);
      if (!materializer.active.has(shape)) {
        const {onEnd} = playback;
        stop();
        draw();
        onEnd?.();
        return;
      }
      draw();
      raf = requestAnimationFrame(frame);
    }
    return {
      dispose,
      show(nextView, axis) {
        if (nextView !== view) stop();
        view = nextView;
        guides.root.visible = outline.visible = view === 'measure';
        guides.select(axis);
        fit();
      },
      playFormation({speed = 1, onEnd} = {}) {
        stop();
        if (view !== 'mesh' || disposed || signal.aborted) return;
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          cloud ??= formationCloud(shape, box, asset?.showcaseScan);
          cloud.advance(0);
          materializer.start(shape, {cloudGeometry: cloud.geometry, previewGeometry, timing: FORMATION});
        }
        draw();
        playback = {speed, onEnd, elapsed: 0, last: performance.now()};
        raf = requestAnimationFrame(frame);
      },
      setFormationPaused(paused) {
        if (!playback) return;
        if (paused) {
          cancelAnimationFrame(raf);
          raf = 0;
        } else if (!raf) {
          playback.last = performance.now();
          raf = requestAnimationFrame(frame);
        }
      },
      setFormationSpeed(speed) {
        if (playback && Number.isFinite(speed) && speed > 0) playback.speed = speed;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
