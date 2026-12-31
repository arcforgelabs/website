import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const POINT_CAP = 12288;
const SAMPLE_BASE_W = 160;
const MATRIX_COUNT = 1800;

/** Default URL for scripts/portrait-preprocess-server.py */
export const PORTRAIT_GPU_SERVER_DEFAULT = "http://127.0.0.1:8766";

/** Same object-fit:cover + object-position crop as CSS on .company-profile-photo */
export function computeCoverCrop(
  imageWidth,
  imageHeight,
  containerAspect,
  objectPositionX = 0.5,
  objectPositionY = 0.5,
) {
  const sourceRatio = imageWidth / imageHeight;
  if (sourceRatio > containerAspect) {
    const sh = imageHeight;
    const sw = imageHeight * containerAspect;
    return {
      sx: (imageWidth - sw) * objectPositionX,
      sy: 0,
      sw,
      sh,
    };
  }

  const sw = imageWidth;
  const sh = imageWidth / containerAspect;
  return {
    sx: 0,
    sy: (imageHeight - sh) * objectPositionY,
    sw,
    sh,
  };
}

function getSampleDimensions(containerAspect, useViewport = false) {
  if (!useViewport) {
    return { sampleW: SAMPLE_BASE_W, sampleH: 200 };
  }
  const sampleW = SAMPLE_BASE_W;
  const sampleH = Math.max(64, Math.round(sampleW / Math.max(containerAspect, 0.2)));
  return { sampleW, sampleH };
}

/** Map viewport UV (0–1) to world units: width 2×aspect, height 2 (matches ortho frustum). */
function viewportToWorld(xPx, yPx, sampleW, sampleH, viewportAspect) {
  const u = xPx / sampleW;
  const v = yPx / sampleH;
  return {
    x: (u - 0.5) * 2 * viewportAspect,
    y: -(v - 0.5) * 2,
  };
}

/** Tune portrait placement without touching shaders. */
export const PORTRAIT_LAYOUT = {
  breakpointPx: 860,
  desktop: { offsetX: 1.38, offsetY: -0.04, scale: 1.82 },
  mobile: { offsetX: 0, offsetY: 0.2, scale: 1.58 },
};

export const PORTRAIT_PROFILE_LAYOUT = {
  breakpointPx: 860,
  refWidthPx: 288,
  refHeightPx: 360,
  autoFit: false,
  fillFactor: 1,
  desktop: { offsetX: 0, offsetY: 0, scale: 1 },
  mobile: { offsetX: 0, offsetY: 0, scale: 1 },
};

export function initCompanyFacefield(options) {
  const {
    canvas,
    mount = canvas.parentElement,
    portraitFrame = null,
    layout = PORTRAIT_LAYOUT,
    portraitUrl = "./assets/portraits/samuel-effect-cutout.png",
    photoUrl = null,
    statusEl = null,
    inputEl = null,
    dropZone = null,
    effectInputEl = null,
    photoInputEl = null,
    effectDropZone = null,
    photoDropZone = null,
    depthInputEl = null,
    detailInputEl = null,
    depthDropZone = null,
    detailDropZone = null,
    packInputEl = null,
    controls = {},
    enableUpload = false,
    matrixOpacity = 0.72,
    bloomStrength = 0.55,
    faceOpacity = 0.34,
    pointSize = 0.007,
    glitchIntensity = 0.19,
    depth = 0.9,
    sparseness = 0.52,
    sizeJitter = 0.72,
    portraitFov = 32,
    portraitParallax = 0.014,
    portraitAlignPhoto = false,
    photoElement = null,
    objectPosition = { x: 0.5, y: 0.16 },
    transparentScene = false,
    enableBloom = true,
    depthUrl = null,
    detailUrl = null,
    depthInvert = false,
    featureBoost = 1.75,
    threshold = 0.1,
    requireDetailMaps = null,
  } = options;

  let mustUseDetailMaps = requireDetailMaps ?? Boolean(depthUrl && detailUrl);

  const setRequireDetailMaps = (required) => {
    mustUseDetailMaps = Boolean(required);
  };

  const resolvedPhotoUrl = photoUrl ?? portraitUrl;
  const resolvedEffectInput = effectInputEl ?? inputEl;
  const resolvedEffectDrop = effectDropZone ?? dropZone;
  const faceBaseRotationY = portraitAlignPhoto ? 0 : Math.PI + 0.12;
  const fitProfileCameraDistance = (fovDeg) => 1 / Math.tan((fovDeg * Math.PI) / 360);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x030407, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));

  const scene = new THREE.Scene();
  if (!transparentScene) {
    scene.fog = new THREE.FogExp2(0x030407, 0.032);
  }

  const camera = portraitAlignPhoto
    ? new THREE.PerspectiveCamera(portraitFov, 1, 0.1, 100)
    : new THREE.PerspectiveCamera(42, 1, 0.1, 80);

  if (portraitAlignPhoto) {
    camera.position.set(0, 0, fitProfileCameraDistance(portraitFov));
  } else {
    camera.position.set(0, 0.08, 8.4);
  }

  const updateCameraFrustum = (width, height) => {
    const aspect = width / Math.max(height, 1);
    camera.aspect = aspect;
    if (portraitAlignPhoto) {
      camera.position.z = fitProfileCameraDistance(camera.fov);
    }
    camera.updateProjectionMatrix();
  };

  const root = new THREE.Group();
  scene.add(root);

  const face = createFaceField({ faceOpacity, pointSize, glitchIntensity, depth, sparseness, sizeJitter });
  face.mesh.rotation.y = faceBaseRotationY;
  root.add(face.mesh);

  const matrix = createMatrixLayer(matrixOpacity);
  root.add(matrix.mesh);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  let bloomPass = null;
  if (enableBloom) {
    bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), bloomStrength, 0.48, 0.18);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }

  const renderScene = () => {
    if (enableBloom) {
      composer.render();
      return;
    }
    renderer.render(scene, camera);
  };

  const pointer = new THREE.Vector2();
  const targetPointer = new THREE.Vector2();
  let elapsed = 0;
  let frameId = 0;
  let lastSampleAspect = 0;
  let portraitBitmap = null;
  let depthBitmap = null;
  let detailBitmap = null;
  let effectLabel = "Samuel Rodda";
  let photoLabel = "Samuel Rodda";
  let mapSourceLabel = null;
  let portraitLoadState = "loading";
  let photoObjectUrl = null;
  let lastPhotoBlob = null;
  let effectLoadId = 0;
  let photoLoadId = 0;
  let mapLoadId = 0;
  let activeParallax = portraitParallax;
  let activeFov = portraitFov;
  const objectPos = { x: objectPosition.x, y: objectPosition.y };

  if (photoElement) {
    photoElement.style.objectPosition = `${objectPos.x * 100}% ${objectPos.y * 100}%`;
  }

  const getContainerAspect = () => {
    const rect = (photoElement?.parentElement ?? mount).getBoundingClientRect();
    return rect.width / Math.max(rect.height, 1);
  };

  const setStatus = (message) => {
    if (statusEl) statusEl.textContent = message;
  };

  const hasRequiredMaps = () => Boolean(depthBitmap && detailBitmap);

  const setPortraitLoadState = (state) => {
    portraitLoadState = state;
    mount?.setAttribute("data-portrait-state", state);
    canvas.style.visibility = state === "ready" ? "visible" : "hidden";
    face.mesh.visible = state === "ready";
  };

  const mapsAlignWithEffect = () => {
    if (!portraitBitmap || !depthBitmap) return !depthBitmap;
    return depthBitmap.width === portraitBitmap.width && depthBitmap.height === portraitBitmap.height;
  };

  const ensureMapsAlignWithEffect = () => {
    if (!depthBitmap || !portraitBitmap) return true;
    if (mapsAlignWithEffect()) return true;
    console.warn(
      "[company-facefield] Depth/detail maps do not match the effect image size — clearing maps.",
    );
    depthBitmap?.close();
    detailBitmap?.close();
    depthBitmap = null;
    detailBitmap = null;
    mapSourceLabel = null;
    return false;
  };

  const formatStatus = () => {
    const mapPart = hasRequiredMaps()
      ? `Maps: ${mapSourceLabel ?? "loaded"}`
      : mustUseDetailMaps
        ? "Maps: waiting"
        : "Maps: none";
    return `Effect: ${effectLabel} · ${mapPart} · Photo: ${photoLabel}`;
  };

  const refreshStatus = () => {
    setStatus(formatStatus());
  };

  const syncControls = (changedControl = null) => {
    if (controls.pointSize) face.mesh.material.uniforms.uPointSize.value = Number(controls.pointSize.value);
    if (controls.depth) face.mesh.material.uniforms.uDepth.value = Number(controls.depth.value);
    if (controls.glitch) face.mesh.material.uniforms.uGlitch.value = Number(controls.glitch.value);
    if (controls.matrix) matrix.material.uniforms.uOpacity.value = Number(controls.matrix.value);
    if (controls.faceOpacity) face.mesh.material.uniforms.uFaceAlpha.value = Number(controls.faceOpacity.value);
    if (controls.sparseness) face.mesh.material.uniforms.uSparseness.value = Number(controls.sparseness.value);
    if (controls.sizeJitter) face.mesh.material.uniforms.uSizeJitter.value = Number(controls.sizeJitter.value);
    if (controls.bloom && bloomPass) bloomPass.strength = Number(controls.bloom.value);
    if (controls.parallax) activeParallax = Number(controls.parallax.value);
    if (controls.fov) {
      activeFov = Number(controls.fov.value);
      if (portraitAlignPhoto) {
        camera.fov = activeFov;
        camera.position.z = fitProfileCameraDistance(activeFov);
        camera.updateProjectionMatrix();
      }
    }

    if (controls.objectPosY && photoElement) {
      objectPos.y = Number(controls.objectPosY.value);
      photoElement.style.objectPosition = `${objectPos.x * 100}% ${objectPos.y * 100}%`;
    }

    const shouldResample =
      changedControl &&
      portraitBitmap &&
      (changedControl === controls.threshold ||
        changedControl === controls.objectPosY ||
        changedControl === controls.depthInvert ||
        changedControl === controls.featureBoost ||
        changedControl === controls.sparseness);
    if (shouldResample) void loadSamples(portraitBitmap, effectLabel, true);
  };

  const isMobileLayout = () => window.innerWidth <= layout.breakpointPx;

  const resolvePortraitScale = (preset) => {
    if (!layout.autoFit) return preset.scale;

    const canvasRect = canvas.getBoundingClientRect();
    const refWidth = layout.refWidthPx ?? 288;
    const refHeight = layout.refHeightPx ?? refWidth * 1.25;
    const widthRatio = canvasRect.width / refWidth;
    const heightRatio = canvasRect.height / refHeight;
    const fitMultiplier =
      Math.min(widthRatio, heightRatio * 1.12) * (layout.fillFactor ?? 1);

    return preset.scale * fitMultiplier;
  };

  const updatePortraitLayout = () => {
    const preset = isMobileLayout() ? layout.mobile : layout.desktop;

    if (portraitAlignPhoto) {
      face.mesh.position.set(0, 0, 0);
      face.mesh.scale.set(1, 1, 0.82);
      face.mesh.rotation.y = faceBaseRotationY;
      face.mesh.rotation.x = 0.03;
      return;
    }

    const canvasRect = canvas.getBoundingClientRect();
    const scale = resolvePortraitScale(preset);

    if (!isMobileLayout() && portraitFrame) {
      const frame = portraitFrame.getBoundingClientRect();
      const cx = (frame.left + frame.width * 0.5 - canvasRect.left) / Math.max(canvasRect.width, 1);
      const cy = (frame.top + frame.height * 0.52 - canvasRect.top) / Math.max(canvasRect.height, 1);
      const worldSpanX = 4.4 * (canvasRect.width / Math.max(canvasRect.height, 1));
      face.mesh.position.x = (cx - 0.5) * worldSpanX;
      face.mesh.position.y = -(cy - 0.5) * 2.75;
    } else {
      face.mesh.position.x = preset.offsetX;
      face.mesh.position.y = preset.offsetY;
    }

    face.mesh.scale.set(scale, scale, scale * 0.7);
  };

  const resize = () => {
    const rect = mount.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    updateCameraFrustum(width, height);
    face.mesh.material.uniforms.uResolution.value.set(width, height);
    updatePortraitLayout();
    resamplePortraitIfNeeded();
  };

  const onPointerMove = (event) => {
    const targetRect = portraitAlignPhoto
      ? mount.getBoundingClientRect()
      : !isMobileLayout() && portraitFrame
        ? portraitFrame.getBoundingClientRect()
        : canvas.getBoundingClientRect();
    targetPointer.x = ((event.clientX - targetRect.left) / Math.max(targetRect.width, 1)) * 2 - 1;
    targetPointer.y = -(((event.clientY - targetRect.top) / Math.max(targetRect.height, 1)) * 2 - 1);
  };

  const getSamplingOptions = () => ({
    objectPositionX: objectPos.x,
    objectPositionY: objectPos.y,
    containerAspect: getContainerAspect(),
    viewportMapping: portraitAlignPhoto ? "viewport" : "legacy",
    depthBitmap,
    detailBitmap,
    depthInvert: controls.depthInvert ? Boolean(controls.depthInvert.checked) : depthInvert,
    featureBoost: Number(controls.featureBoost?.value ?? featureBoost),
    sparseness: Number(controls.sparseness?.value ?? sparseness),
    randomScatter: detailBitmap
      ? 0.1 + (1 - Number(controls.sparseness?.value ?? sparseness)) * 0.22
      : 0.55,
  });

  const loadSamples = async (bitmap, label, resample = false) => {
    if (mustUseDetailMaps && !hasRequiredMaps()) return null;
    if (mustUseDetailMaps && !mapsAlignWithEffect()) {
      setPortraitLoadState("error");
      setStatus("Depth/detail maps do not match the effect image size.");
      return null;
    }

    const sampleThreshold = controls.threshold ? Number(controls.threshold.value) : threshold;
    const samples = samplePortrait(bitmap, sampleThreshold, getSamplingOptions());
    if (!resample) {
      bitmap.close?.();
    }
    face.updateSamples(samples);
    lastSampleAspect = getContainerAspect();
    effectLabel = label;
    setPortraitLoadState("ready");
    refreshStatus();
    return samples;
  };

  const setPortraitPhoto = (source, label) => {
    if (!photoElement) return;
    if (photoObjectUrl) {
      URL.revokeObjectURL(photoObjectUrl);
      photoObjectUrl = null;
    }
    if (source instanceof File || source instanceof Blob) {
      lastPhotoBlob = source;
      photoObjectUrl = URL.createObjectURL(source);
      photoElement.src = photoObjectUrl;
    } else if (typeof source === "string") {
      photoElement.src = source;
    }
    photoElement.style.objectPosition = `${objectPos.x * 100}% ${objectPos.y * 100}%`;
    photoLabel = label;
    refreshStatus();
  };

  const loadEffectFile = async (file) => {
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      setStatus("Effect image: use PNG, JPG, or WebP.");
      return;
    }

    const loadId = ++effectLoadId;
    setStatus(`Sampling effect from ${file.name}...`);

    try {
      portraitBitmap?.close?.();
      depthBitmap?.close?.();
      detailBitmap?.close?.();
      depthBitmap = null;
      detailBitmap = null;
      mapSourceLabel = null;
      portraitBitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (loadId !== effectLoadId) {
        portraitBitmap.close?.();
        portraitBitmap = null;
        return;
      }
      effectLabel = file.name;
      await loadSamples(portraitBitmap, effectLabel, true);
    } catch {
      if (loadId === effectLoadId) setStatus("Could not load the effect image.");
    }
  };

  const loadDepthFile = async (file) => {
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      setStatus("Depth map: use PNG, JPG, or WebP.");
      return;
    }

    const loadId = ++mapLoadId;
    try {
      depthBitmap?.close?.();
      depthBitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (loadId !== mapLoadId) return;
      if (!ensureMapsAlignWithEffect()) {
        setStatus("Depth map size does not match effect — pick maps generated from the same effect file.");
        return;
      }
      mapSourceLabel = file.name;
      if (portraitBitmap) await loadSamples(portraitBitmap, effectLabel, true);
      else setStatus(`Depth map loaded: ${file.name}`);
    } catch {
      if (loadId === mapLoadId) setStatus("Could not load depth map.");
    }
  };

  const loadDetailFile = async (file) => {
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      setStatus("Detail map: use PNG, JPG, or WebP.");
      return;
    }

    const loadId = ++mapLoadId;
    try {
      detailBitmap?.close?.();
      detailBitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (loadId !== mapLoadId) return;
      if (!ensureMapsAlignWithEffect()) {
        setStatus("Detail map size does not match effect — pick maps generated from the same effect file.");
        return;
      }
      if (!mapSourceLabel) mapSourceLabel = file.name;
      if (portraitBitmap) await loadSamples(portraitBitmap, effectLabel, true);
      else setStatus(`Detail map loaded: ${file.name}`);
    } catch {
      if (loadId === mapLoadId) setStatus("Could not load detail map.");
    }
  };

  const buildDetailFromEffect = async () => {
    if (!portraitBitmap) {
      setStatus("Load an effect source first.");
      return;
    }
    detailBitmap?.close?.();
    detailBitmap = await createDetailBitmapFromSource(portraitBitmap, getSamplingOptions());
    await loadSamples(portraitBitmap, effectLabel, true);
  };

  const loadPortraitPack = async (packFile) => {
    let pack;
    try {
      pack = JSON.parse(await packFile.text());
    } catch {
      setStatus("Portrait pack: invalid JSON.");
      return;
    }
    if (!pack?.effect) {
      setStatus("Portrait pack: missing effect filename.");
      return;
    }

    const pickFile = (name) => {
      const files = packFile.packFiles ?? [];
      return files.find((f) => f.name === name || f.webkitRelativePath?.endsWith(`/${name}`)) ?? null;
    };

    const effectFile = pickFile(pack.effect);
    if (!effectFile) {
      setStatus(`Portrait pack: could not find ${pack.effect} in folder.`);
      return;
    }

    await loadEffectFile(effectFile);
    const depthName = pack.depth ?? pack.effect.replace(/(\.[^.]+)$/, "-depth$1");
    const detailName = pack.detail ?? pack.effect.replace(/(\.[^.]+)$/, "-detail$1");
    const depthFile = pickFile(depthName);
    const detailFile = pickFile(detailName);
    if (depthFile) await loadDepthFile(depthFile);
    if (detailFile) await loadDetailFile(detailFile);

    const photoName = pack.photo;
    if (photoName) {
      const photoFile = pickFile(photoName);
      if (photoFile) await loadPhotoFile(photoFile);
      else setStatus(`Portrait pack: could not find photo ${photoName} in folder.`);
    }
  };

  const loadPhotoFile = async (file) => {
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      setStatus("Photo layer: use PNG, JPG, or WebP.");
      return;
    }

    const loadId = ++photoLoadId;
    setStatus(`Loading photo layer: ${file.name}...`);

    try {
      if (loadId !== photoLoadId) return;
      setPortraitPhoto(file, file.name);
    } catch {
      if (loadId === photoLoadId) setStatus("Could not load the photo layer.");
    }
  };

  /** @deprecated Use loadEffectFile — kept for single-upload callers */
  const loadFile = async (file) => {
    await loadEffectFile(file);
    await loadPhotoFile(file);
  };

  const loadDefaultEffect = async () => {
    const loadId = ++effectLoadId;
    try {
      setStatus("Loading portrait field...");
      const response = await fetch(portraitUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      if (loadId !== effectLoadId) return;

      portraitBitmap?.close?.();
      if (!depthUrl && !detailUrl) {
        depthBitmap?.close?.();
        detailBitmap?.close?.();
        depthBitmap = null;
        detailBitmap = null;
      }
      portraitBitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      if (loadId !== effectLoadId) {
        portraitBitmap.close?.();
        portraitBitmap = null;
        return;
      }

      const effectName = portraitUrl.split("/").pop()?.split("?")[0];
      if (effectName) effectLabel = effectName;

      if (!depthUrl && !detailUrl) {
        await loadSamples(portraitBitmap, effectLabel, true);
      }
    } catch {
      if (loadId !== effectLoadId) return;
      setPortraitLoadState("error");
      setStatus("Could not load the effect image.");
      throw new Error("effect load failed");
    }
  };

  const loadDefaultPhoto = async () => {
    const loadId = ++photoLoadId;
    try {
      const response = await fetch(resolvedPhotoUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      if (loadId !== photoLoadId) return;
      setPortraitPhoto(blob, "Samuel Rodda");
    } catch {
      if (loadId !== photoLoadId) return;
      if (photoElement) photoElement.src = resolvedPhotoUrl;
      photoLabel = "Samuel Rodda";
      refreshStatus();
    }
  };

  const loadDefaultMaps = async () => {
    if (!depthUrl && !detailUrl) return;

    const loadId = ++mapLoadId;
    try {
      if (depthUrl) {
        const response = await fetch(depthUrl);
        if (!response.ok) throw new Error(`depth HTTP ${response.status}`);
        const blob = await response.blob();
        if (loadId !== mapLoadId) return;
        depthBitmap?.close?.();
        depthBitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      }

      if (detailUrl) {
        const response = await fetch(detailUrl);
        if (!response.ok) throw new Error(`detail HTTP ${response.status}`);
        const blob = await response.blob();
        if (loadId !== mapLoadId) return;
        detailBitmap?.close?.();
        detailBitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      }

      if (!ensureMapsAlignWithEffect()) {
        setPortraitLoadState("error");
        setStatus(
          "Baked depth/detail maps do not match the effect image — regenerate maps from the effect file (not the photo background).",
        );
        throw new Error("map size mismatch");
      }

      if (depthUrl) mapSourceLabel = depthUrl.split("/").pop()?.split("?")[0] ?? mapSourceLabel;
      if (detailUrl && !mapSourceLabel) {
        mapSourceLabel = detailUrl.split("/").pop()?.split("?")[0] ?? mapSourceLabel;
      }
    } catch (error) {
      if (loadId !== mapLoadId) return;
      console.warn("[company-facefield] Could not load portrait maps:", error);
      depthBitmap?.close?.();
      detailBitmap?.close?.();
      depthBitmap = null;
      detailBitmap = null;
      mapSourceLabel = null;
      setPortraitLoadState("error");
      setStatus("Could not load baked depth/detail maps.");
      throw error;
    }
  };

  const loadDefaultPortrait = async () => {
    setPortraitLoadState("loading");
    try {
      await loadDefaultEffect();
      if (!portraitBitmap) throw new Error("effect missing");
      if (mustUseDetailMaps) await loadDefaultMaps();
      await loadDefaultPhoto();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (mustUseDetailMaps && !hasRequiredMaps()) throw new Error("maps missing");
      const samples = await loadSamples(portraitBitmap, effectLabel, true);
      if (mustUseDetailMaps && !samples) throw new Error("portrait commit failed");
    } catch (error) {
      setPortraitLoadState("error");
      face.mesh.geometry.instanceCount = 0;
      console.warn("[company-facefield] Portrait stack failed to load:", error);
    }
  };

  const reloadDefaultMaps = async () => {
    if (!depthUrl && !detailUrl) return false;
    setPortraitLoadState("loading");
    try {
      await loadDefaultMaps();
      if (!portraitBitmap || !hasRequiredMaps()) return false;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const samples = await loadSamples(portraitBitmap, effectLabel, true);
      return Boolean(samples);
    } catch {
      setPortraitLoadState("error");
      return false;
    }
  };

  const resamplePortraitIfNeeded = () => {
    if (!portraitAlignPhoto || !portraitBitmap) return;
    const containerAspect = getContainerAspect();
    if (Math.abs(containerAspect - lastSampleAspect) < 0.015) return;
    void loadSamples(portraitBitmap, effectLabel, true);
  };

  const bindFileUpload = (inputEl, dropZone, onFile) => {
    if (!enableUpload) return;

    if (inputEl) {
      inputEl.addEventListener("change", async () => {
        const file = inputEl.files?.[0];
        if (file) await onFile(file);
        inputEl.value = "";
      });
    }

    if (!dropZone) return;

    for (const eventName of ["dragenter", "dragover"]) {
      dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        dropZone.dataset.active = "true";
      });
    }
    for (const eventName of ["dragleave", "drop"]) {
      dropZone.addEventListener(eventName, (event) => {
        event.preventDefault();
        if (eventName === "drop") dropZone.dataset.active = "false";
      });
    }
    dropZone.addEventListener("drop", async (event) => {
      const file = event.dataTransfer?.files?.[0];
      if (file) await onFile(file);
    });
  };

  const animate = () => {
    frameId = requestAnimationFrame(animate);
    elapsed += 0.016;
    if (portraitAlignPhoto) {
      pointer.lerp(targetPointer, 0.045);
      const px = activeParallax;
      root.rotation.y = pointer.x * px;
      root.rotation.x = pointer.y * -px * 0.55;
      face.mesh.rotation.y = faceBaseRotationY + pointer.x * px * 1.4;
      face.mesh.rotation.x = 0.03 + pointer.y * -px * 0.9;
    } else {
      pointer.lerp(targetPointer, 0.06);
      root.rotation.y = pointer.x * 0.025;
      root.rotation.x = pointer.y * -0.0125;
      face.mesh.rotation.y = faceBaseRotationY + pointer.x * 0.04;
      face.mesh.rotation.x = 0.03 + pointer.y * -0.025;
    }
    face.mesh.material.uniforms.uTime.value = elapsed;
    face.mesh.material.uniforms.uPointer.value.copy(pointer);
    matrix.material.uniforms.uTime.value = elapsed;
    renderScene();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(mount);
  if (portraitFrame) resizeObserver.observe(portraitFrame);
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("resize", updatePortraitLayout, { passive: true });

  bindFileUpload(resolvedEffectInput, resolvedEffectDrop, loadEffectFile);
  bindFileUpload(photoInputEl, photoDropZone, loadPhotoFile);
  bindFileUpload(depthInputEl, depthDropZone, loadDepthFile);
  bindFileUpload(detailInputEl, detailDropZone, loadDetailFile);

  if (packInputEl) {
    packInputEl.addEventListener("change", async () => {
      const files = [...(packInputEl.files ?? [])];
      packInputEl.value = "";
      if (!files.length) return;
      const packJson = files.find((f) => f.name.endsWith(".portrait-pack.json"));
      if (!packJson) {
        setStatus("Select a folder containing a .portrait-pack.json file.");
        return;
      }
      packJson.packFiles = files;
      await loadPortraitPack(packJson);
    });
  }

  Object.values(controls).forEach((control) => {
    if (control) control.addEventListener("input", () => syncControls(control));
  });

  resize();
  syncControls();
  setPortraitLoadState("loading");
  face.mesh.geometry.instanceCount = 0;
  face.mesh.visible = false;
  void loadDefaultPortrait();
  animate();

  const bitmapToPngBlob = async (bitmap) => {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not encode effect image."));
      }, "image/png");
    });
  };

  const base64ToFile = (b64, filename, mime = "image/png") => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], filename, { type: mime });
  };

  const applyGeneratedMaps = async (depthB64, detailB64) => {
    if (depthB64) await loadDepthFile(base64ToFile(depthB64, "generated-depth.png"));
    if (detailB64) await loadDetailFile(base64ToFile(detailB64, "generated-detail.png"));
  };

  const generateMapsFromEffect = async (apiBase = "", { fast = false } = {}) => {
    if (!portraitBitmap) throw new Error("Load an effect source first.");

    const base = apiBase.replace(/\/$/, "");
    const endpoint = fast
      ? base
        ? `${base}/api/gpu/generate-fast`
        : "/api/gpu/generate-fast"
      : base
        ? `${base}/api/gpu/generate`
        : "/api/gpu/generate";
    setStatus(fast ? "Generating maps (fast)…" : "Generating depth + detail…");

    const blob = await bitmapToPngBlob(portraitBitmap);
    const form = new FormData();
    form.append("image", blob, "effect.png");

    const response = await fetch(endpoint, { method: "POST", body: form });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("GPU server returned invalid JSON. Start portrait-preprocess-server.py.");
    }

    if (!response.ok || !data.ok) {
      throw new Error(data.error || `GPU server HTTP ${response.status}`);
    }

    await applyGeneratedMaps(data.depth, data.detail);
    mapSourceLabel = `GPU ← ${effectLabel}`;
    setStatus(`Maps from ${data.device} (${data.model}) · ${formatStatus()}`);
    return data;
  };

  const checkGpuServer = async (apiBase = "") => {
    const base = apiBase.replace(/\/$/, "");
    const healthPath = base ? `${base}/api/gpu/health` : "/api/gpu/health";
    const response = await fetch(healthPath, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };

  const warmupGpuServer = async (apiBase = "") => {
    const base = apiBase.replace(/\/$/, "");
    const path = base ? `${base}/api/gpu/warmup` : "/api/gpu/warmup";
    const response = await fetch(path, { method: "POST", signal: AbortSignal.timeout(120000) });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  };

  const clearDepthDetailMaps = () => {
    depthBitmap?.close?.();
    detailBitmap?.close?.();
    depthBitmap = null;
    detailBitmap = null;
    mapSourceLabel = null;
    face.mesh.geometry.instanceCount = 0;
    if (mustUseDetailMaps) {
      setPortraitLoadState("loading");
    } else if (portraitBitmap) {
      void loadSamples(portraitBitmap, effectLabel, true);
    }
  };

  const getSourceState = () => ({
    effectLabel,
    photoLabel,
    mapSourceLabel,
    portraitLoadState,
    requireDetailMaps: mustUseDetailMaps,
    hasDepthMap: Boolean(depthBitmap),
    hasDetailMap: Boolean(detailBitmap),
    mapsAlignWithEffect: mapsAlignWithEffect(),
    effectSize: portraitBitmap ? [portraitBitmap.width, portraitBitmap.height] : null,
    depthSize: depthBitmap ? [depthBitmap.width, depthBitmap.height] : null,
    detailSize: detailBitmap ? [detailBitmap.width, detailBitmap.height] : null,
    portraitUrl,
    photoUrl: resolvedPhotoUrl,
    depthUrl,
    detailUrl,
  });

  const exportPortraitPack = async () => {
    if (!portraitBitmap) throw new Error("Load an effect source before baking to production.");
    if (mustUseDetailMaps && !hasRequiredMaps()) {
      throw new Error("GPU depth + detail maps are required before baking to production.");
    }
    const effect = await bitmapToPngBlob(portraitBitmap);
    const depth = await bitmapToPngBlob(depthBitmap);
    const detail = await bitmapToPngBlob(detailBitmap);
    let photo = lastPhotoBlob;
    if (!photo) {
      const response = await fetch(resolvedPhotoUrl);
      if (!response.ok) throw new Error("Could not read the photo background for export.");
      photo = await response.blob();
    }
    return { effect, depth, detail, photo };
  };

  return {
    destroy() {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", updatePortraitLayout);
      portraitBitmap?.close?.();
      depthBitmap?.close?.();
      detailBitmap?.close?.();
      if (photoObjectUrl) URL.revokeObjectURL(photoObjectUrl);
      renderer.dispose();
    },
    reloadPortrait: loadDefaultPortrait,
    reloadEffect: loadDefaultEffect,
    reloadPhoto: loadDefaultPhoto,
    reloadDefaultMaps,
    loadEffectFile,
    loadPhotoFile,
    loadDepthFile,
    loadDetailFile,
    buildDetailFromEffect,
    generateMapsFromEffect,
    checkGpuServer,
    warmupGpuServer,
    clearDepthDetailMaps,
    setRequireDetailMaps,
    getSourceState,
    exportPortraitPack,
  };
}

function createFaceField({
  faceOpacity = 0.34,
  pointSize = 0.007,
  glitchIntensity = 0.19,
  depth = 0.9,
  sparseness = 0.52,
  sizeJitter = 0.72,
} = {}) {
  const plane = new THREE.PlaneGeometry(1, 1, 1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.attributes.position = plane.attributes.position;
  geometry.attributes.uv = plane.attributes.uv;
  geometry.instanceCount = POINT_CAP;

  const instancePosition = new Float32Array(POINT_CAP * 3);
  const instanceData = new Float32Array(POINT_CAP * 4);
  const instanceSeed = new Float32Array(POINT_CAP * 4);

  for (let index = 0; index < POINT_CAP; index += 1) {
    const offset = index * 4;
    instanceSeed[offset] = Math.random();
    instanceSeed[offset + 1] = Math.random();
    instanceSeed[offset + 2] = Math.random();
    instanceSeed[offset + 3] = Math.random();
  }

  geometry.setAttribute("iPosition", new THREE.InstancedBufferAttribute(instancePosition, 3));
  geometry.setAttribute("iData", new THREE.InstancedBufferAttribute(instanceData, 4));
  geometry.setAttribute("iSeed", new THREE.InstancedBufferAttribute(instanceSeed, 4));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPointSize: { value: pointSize },
      uDepth: { value: depth },
      uGlitch: { value: glitchIntensity },
      uFaceAlpha: { value: faceOpacity },
      uSparseness: { value: sparseness },
      uSizeJitter: { value: sizeJitter },
      uPointer: { value: new THREE.Vector2() },
      uResolution: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uPointSize;
      uniform float uDepth;
      uniform float uGlitch;
      uniform float uFaceAlpha;
      uniform float uSparseness;
      uniform float uSizeJitter;
      uniform vec2 uPointer;
      uniform vec2 uResolution;
      attribute vec3 iPosition;
      attribute vec4 iData;
      attribute vec4 iSeed;
      varying float vShade;
      varying float vBlur;
      varying float vEdge;
      varying float vDepthLift;
      varying float vShow;
      varying vec2 vUvLocal;
      varying vec3 vColor;

      float hash(float n) {
        return fract(sin(n) * 43758.5453123);
      }

      void main() {
        vec3 pos = iPosition;
        float luma = iData.x;
        float alpha = iData.y;
        float edge = iData.z;
        float depth = iData.w;
        float hideRoll = iSeed.x * mix(0.08, 0.4, uSparseness);
        float show = smoothstep(hideRoll, mix(0.82, 0.38, uSparseness), 1.0);
        vShow = show;

        float band = floor(pos.y * 9.0 + cos(pos.y * 7.0 + uTime * 12.0) * 1.4);
        float bandRand = hash(band + floor(uTime * 15.0));
        float glitchMask = step(0.72, bandRand) * uGlitch;
        pos.x += glitchMask * (hash(band + 4.2) - 0.5) * 0.72;
        float depthOffset = (depth - 0.5) * uDepth;
        pos.z += depthOffset;

        vec2 pointerDelta = pos.xy - uPointer * vec2(2.3, 1.25);
        float pointerGlow = 1.0 / (1.0 + dot(pointerDelta, pointerDelta) * 1.8);
        float scanline = smoothstep(0.035, 0.0, abs(fract(uTime * -0.45 - pos.y * 0.38) - 0.5));

        float blur = clamp(abs(depth - 0.55) * 1.8, 0.0, 1.0);
        float feature = clamp(edge, 0.0, 1.0);
        float seedSize = 0.42 + iSeed.w * uSizeJitter;
        float size = uPointSize * seedSize * (0.48 + feature * 2.15 + abs(depthOffset) * 0.32) * max(0.28, alpha);
        size = max(size, 8.0 / uResolution.y);

        vec3 displaced = pos;
        displaced.xy += position.xy * size;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);

        vUvLocal = uv * 2.0 - 1.0;
        vBlur = blur;
        vEdge = edge;
        vDepthLift = depthOffset;
        vShade = alpha * (0.22 + (1.0 - luma) * 0.82 + edge * 0.35 + pointerGlow * 0.22 + scanline * 0.22);
        vShade *= 0.88 + depth * 0.22 + max(0.0, depthOffset) * 0.16;
        vShade *= 1.0 + glitchMask * 1.6;
        vec3 warm = vec3(0.96, 0.95, 0.90);
        vec3 cobalt = vec3(0.57, 0.85, 0.95);
        vec3 accent = vec3(1.0, 0.30, 0.30);
        vColor = mix(warm, cobalt, glitchMask + edge * 0.25);
        vColor = mix(vColor, accent, glitchMask * 0.35);
      }
    `,
    fragmentShader: `
      varying float vShade;
      varying float vBlur;
      varying float vEdge;
      varying float vDepthLift;
      varying float vShow;
      varying vec2 vUvLocal;
      varying vec3 vColor;
      uniform float uFaceAlpha;

      void main() {
        if (vShow < 0.02) discard;
        float d = length(vUvLocal);
        float core = 1.0 - smoothstep(0.05 + vEdge * 0.05, 0.62 + vBlur * 0.1, d);
        float dotMask = smoothstep(1.0, 0.18 + vEdge * 0.14, d);
        float alpha = dotMask * core * vShade * vShow;
        vec3 color = vColor * vShade * (1.05 + vEdge * 0.45);
        float depthAlpha = 0.9 + clamp(vDepthLift * 0.14, -0.12, 0.18);
        gl_FragColor = vec4(color, alpha * uFaceAlpha * depthAlpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.rotation.y = Math.PI + 0.12;
  mesh.rotation.x = 0.03;
  mesh.position.set(0, 0, 0);
  mesh.scale.set(1.78, 1.78, 1.25);

  return {
    mesh,
    updateSamples(samples) {
      geometry.instanceCount = samples.count;
      geometry.attributes.iPosition.array.set(samples.positions);
      geometry.attributes.iData.array.set(samples.data);
      geometry.attributes.iPosition.needsUpdate = true;
      geometry.attributes.iData.needsUpdate = true;
    },
  };
}

function createMatrixLayer(defaultOpacity = 0.72) {
  const atlas = createGlyphAtlas();
  const plane = new THREE.PlaneGeometry(1, 1, 1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.attributes.position = plane.attributes.position;
  geometry.attributes.uv = plane.attributes.uv;
  geometry.instanceCount = MATRIX_COUNT;

  const instance = new Float32Array(MATRIX_COUNT * 4);
  const seed = new Float32Array(MATRIX_COUNT * 4);

  for (let i = 0; i < MATRIX_COUNT; i += 1) {
    const ix = i * 4;
    instance[ix] = (Math.random() - 0.5) * 12;
    instance[ix + 1] = (Math.random() - 0.5) * 8;
    instance[ix + 2] = -4.5 - Math.random() * 9;
    instance[ix + 3] = 0.08 + Math.random() * 0.08;
    seed[ix] = Math.random();
    seed[ix + 1] = 0.18 + Math.random() * 0.95;
    seed[ix + 2] = Math.floor(Math.random() * 96);
    seed[ix + 3] = Math.random();
  }

  geometry.setAttribute("iMatrix", new THREE.InstancedBufferAttribute(instance, 4));
  geometry.setAttribute("iSeed", new THREE.InstancedBufferAttribute(seed, 4));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uAtlas: { value: atlas },
      uOpacity: { value: defaultOpacity },
    },
    vertexShader: `
      uniform float uTime;
      attribute vec4 iMatrix;
      attribute vec4 iSeed;
      varying vec2 vUv;
      varying float vChar;
      varying float vAlpha;

      void main() {
        float range = 9.0;
        float y = mod(iMatrix.y - uTime * iSeed.y + range * 0.5, range) - range * 0.5;
        vec3 pos = vec3(iMatrix.x, y, iMatrix.z);
        vec3 local = position.xyz;
        local.xy *= vec2(iMatrix.w, iMatrix.w * 1.55);
        pos += local;

        float head = smoothstep(0.96, 1.0, fract((iMatrix.y - uTime * iSeed.y + range * 0.5) / range));
        vAlpha = mix(0.12, 1.0, head) * (0.28 + iSeed.w * 0.72);
        vChar = mod(iSeed.z + floor(uTime * (7.0 + iSeed.y * 15.0)), 96.0);
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vChar;
      varying float vAlpha;

      void main() {
        float cols = 16.0;
        float row = floor(vChar / cols);
        float col = mod(vChar, cols);
        vec2 atlasUv = (vec2(col, row) + vUv) / cols;
        float glyph = texture2D(uAtlas, atlasUv).r;
        vec3 accent = vec3(1.0, 0.30, 0.30);
        vec3 cobalt = vec3(0.57, 0.85, 0.95);
        vec3 color = mix(accent, cobalt, vAlpha);
        gl_FragColor = vec4(color * glyph * vAlpha, glyph * vAlpha * uOpacity);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.position.set(0, 0, -1.2);

  return { mesh, material };
}

function rasterizeCoverCrop(bitmap, containerAspect, objectPositionX, objectPositionY, sampleW, sampleH) {
  const canvas2d = document.createElement("canvas");
  canvas2d.width = sampleW;
  canvas2d.height = sampleH;
  const ctx = canvas2d.getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, sampleW, sampleH);

  const { sx, sy, sw, sh } = computeCoverCrop(
    bitmap.width,
    bitmap.height,
    containerAspect,
    objectPositionX,
    objectPositionY,
  );

  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sampleW, sampleH);
  return ctx.getImageData(0, 0, sampleW, sampleH);
}

/** Laplacian-style detail emphasis from effect source (browser fallback). */
export async function createDetailBitmapFromSource(bitmap, options = {}) {
  const {
    objectPositionX = 0.5,
    objectPositionY = 0.5,
    containerAspect = SAMPLE_BASE_W / 200,
  } = options;
  const sampleW = SAMPLE_BASE_W;
  const sampleH = Math.max(64, Math.round(sampleW / Math.max(containerAspect, 0.2)));
  const color = rasterizeCoverCrop(
    bitmap,
    containerAspect,
    objectPositionX,
    objectPositionY,
    sampleW,
    sampleH,
  );
  const detail = new Uint8ClampedArray(color.data.length);
  const w = sampleW;
  const h = sampleH;
  const px = color.data;

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const luma = getLuma(px, x, y, w);
      const lumaL = getLuma(px, x - 1, y, w);
      const lumaR = getLuma(px, x + 1, y, w);
      const lumaU = getLuma(px, x, y - 1, w);
      const lumaD = getLuma(px, x, y + 1, w);
      const lap = Math.abs(4 * luma - lumaL - lumaR - lumaU - lumaD);
      const edge = Math.min(1, Math.abs(lumaR - lumaL) + Math.abs(lumaD - lumaU));
      const v = Math.min(255, Math.round((lap * 0.72 + edge * 0.55) * 255));
      const o = (y * w + x) * 4;
      detail[o] = v;
      detail[o + 1] = v;
      detail[o + 2] = v;
      detail[o + 3] = 255;
    }
  }

  const canvas2d = document.createElement("canvas");
  canvas2d.width = w;
  canvas2d.height = h;
  canvas2d.getContext("2d").putImageData(new ImageData(detail, w, h), 0, 0);
  return createImageBitmap(canvas2d);
}

function samplePortrait(bitmap, threshold, options = {}) {
  const {
    objectPositionX = 0.5,
    objectPositionY = 0.5,
    containerAspect = SAMPLE_BASE_W / 200,
    viewportMapping = "legacy",
    depthBitmap = null,
    detailBitmap = null,
    depthInvert = false,
    featureBoost = 1.75,
    sparseness = 0.52,
    randomScatter = 0.55,
  } = options;
  const useViewport = viewportMapping === "viewport";
  const { sampleW, sampleH } = getSampleDimensions(containerAspect, useViewport);
  const viewportAspect = sampleW / sampleH;

  const colorData = rasterizeCoverCrop(
    bitmap,
    containerAspect,
    objectPositionX,
    objectPositionY,
    sampleW,
    sampleH,
  );
  const depthData = depthBitmap
    ? rasterizeCoverCrop(
        depthBitmap,
        containerAspect,
        objectPositionX,
        objectPositionY,
        sampleW,
        sampleH,
      )
    : null;
  const detailData = detailBitmap
    ? rasterizeCoverCrop(
        detailBitmap,
        containerAspect,
        objectPositionX,
        objectPositionY,
        sampleW,
        sampleH,
      )
    : null;

  return imageDataToSamples(colorData, threshold, {
    sampleW,
    sampleH,
    viewportAspect,
    viewportMapping,
    depthData,
    detailData,
    depthInvert,
    featureBoost,
    sparseness,
    randomScatter,
  });
}

function mapPixelLuma(pixels, x, y, sampleW) {
  return getLuma(pixels, x, y, sampleW);
}

function imageDataToSamples(image, threshold, dimensions = {}) {
  const sampleW = dimensions.sampleW ?? image.width;
  const sampleH = dimensions.sampleH ?? image.height;
  const viewportAspect = dimensions.viewportAspect ?? sampleW / Math.max(sampleH, 1);
  const useViewport = dimensions.viewportMapping === "viewport";
  const depthPixels = dimensions.depthData?.data ?? null;
  const detailPixels = dimensions.detailData?.data ?? null;
  const depthInvert = Boolean(dimensions.depthInvert);
  const featureBoost = dimensions.featureBoost ?? 1.75;
  const sparseness = dimensions.sparseness ?? 0.52;
  const randomScatter = dimensions.randomScatter ?? 0.55;
  const hasDepthMap = Boolean(depthPixels);
  const hasDetailMap = Boolean(detailPixels);
  const pixels = image.data;
  const candidates = [];
  let transparent = false;

  for (let y = 1; y < sampleH - 1; y += 1) {
    for (let x = 1; x < sampleW - 1; x += 1) {
      const offset = (y * sampleW + x) * 4;
      const r = pixels[offset];
      const g = pixels[offset + 1];
      const b = pixels[offset + 2];
      const a = pixels[offset + 3] / 255;
      if (a < 0.98) transparent = true;

      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const cx = (x / sampleW - 0.5) * 2;
      const cy = (y / sampleH - 0.5) * 2;
      const centerWeight = Math.max(0, 1 - Math.sqrt(cx * cx * 0.75 + cy * cy * 1.05));

      const lumaLeft = getLuma(pixels, x - 1, y, sampleW);
      const lumaRight = getLuma(pixels, x + 1, y, sampleW);
      const lumaUp = getLuma(pixels, x, y - 1, sampleW);
      const lumaDown = getLuma(pixels, x, y + 1, sampleW);
      const edge = Math.min(1, Math.abs(lumaRight - lumaLeft) + Math.abs(lumaDown - lumaUp));
      const nx = (x / sampleW - 0.51) / 0.38;
      const ny = (y / sampleH - 0.48) / 0.48;
      const faceOval = Math.max(0, 1 - Math.sqrt(nx * nx + ny * ny));
      const skinSignal = getSkinSignal(r, g, b) * faceOval;
      const detailWeight = hasDetailMap
        ? mapPixelLuma(detailPixels, x, y, sampleW)
        : edge * 0.65 + (1 - luma) * 0.12;
      const surfaceSignal = faceOval * (0.18 + edge * 1.1 + detailWeight * 0.95);
      const featureStrength = Math.min(
        1,
        edge * 2.4 + detailWeight * (hasDetailMap ? 2.2 : 0.95),
      );
      const shadowSignal =
        Math.max(0, (1 - luma - threshold) * 1.55 + centerWeight * 0.18) *
        (hasDepthMap ? 0.28 + featureStrength * 0.72 : 1);
      const mask = transparent
        ? a
        : Math.max(shadowSignal, skinSignal * 0.58, surfaceSignal * 0.5) - threshold * 0.18;
      if (mask <= 0.025) continue;

      const surface = Math.max(skinSignal, faceOval * 0.35);
      const flatSkin = (1 - featureStrength) * (0.32 + skinSignal * 0.42);
      const score =
        mask *
        (0.1 + featureStrength * 2.35 + Math.random() * randomScatter) *
        (1 - flatSkin * (0.38 + sparseness * 0.52));

      let depthVal = (1 - luma) * 0.58 + edge * 0.42 + surface * 0.22;
      if (hasDepthMap) {
        depthVal = mapPixelLuma(depthPixels, x, y, sampleW);
        if (depthInvert) depthVal = 1 - depthVal;
      }

      candidates.push({
        x,
        y,
        luma,
        alpha: mask,
        edge,
        surface,
        depthVal,
        detailWeight,
        featureStrength,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const effectiveCap = Math.max(2048, Math.floor(POINT_CAP * (1 - sparseness * 0.4)));
  const selected = candidates.slice(0, effectiveCap);
  const positions = new Float32Array(POINT_CAP * 3);
  const data = new Float32Array(POINT_CAP * 4);

  for (let i = 0; i < selected.length; i += 1) {
    const point = selected[i];
    const pi = i * 3;
    const di = i * 4;
    if (useViewport) {
      const world = viewportToWorld(point.x, point.y, sampleW, sampleH, viewportAspect);
      positions[pi] = world.x;
      positions[pi + 1] = world.y;
    } else {
      positions[pi] = (point.x / sampleW - 0.5) * 2.2;
      positions[pi + 1] = -(point.y / sampleH - 0.5) * 2.75;
    }
    positions[pi + 2] = point.depthVal;
    data[di] = point.luma;
    data[di + 1] = Math.min(1, point.alpha * 1.4);
    data[di + 2] = Math.min(
      1,
      point.edge + point.surface * 0.14 + point.detailWeight * 0.32 + point.featureStrength * 0.28,
    );
    data[di + 3] = point.depthVal;
  }

  return {
    positions,
    data,
    count: selected.length,
    transparent,
    viewportAspect,
    hasDepthMap,
    hasDetailMap,
  };
}

function getLuma(pixels, x, y, sampleW) {
  const offset = (y * sampleW + x) * 4;
  return (0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2]) / 255;
}

function getSkinSignal(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const warmth = Math.max(0, (r - b) / 255);
  const redLead = Math.max(0, (r - g) / 255);
  const chroma = max - min;
  const brightness = (r + g + b) / (255 * 3);
  const skinRange = smoothstep(0.28, 0.74, brightness) * (1 - smoothstep(0.94, 1.0, brightness));
  return Math.min(1, skinRange * (warmth * 2.2 + redLead * 1.4 + chroma * 0.55));
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createDemoPortraitSamples() {
  const containerAspect = 0.8;
  const { sampleW, sampleH } = getSampleDimensions(containerAspect);
  const viewportAspect = sampleW / sampleH;
  const canvas2d = document.createElement("canvas");
  canvas2d.width = sampleW;
  canvas2d.height = sampleH;
  const ctx = canvas2d.getContext("2d", { willReadFrequently: true });
  const cx = sampleW * 0.5;
  const cy = sampleH * 0.415;
  const gradient = ctx.createRadialGradient(cx, cy, sampleW * 0.075, cx, cy * 1.15, sampleH * 0.43);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.42, "rgba(80,105,112,1)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillRect(0, 0, sampleW, sampleH);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.ellipse(cx, cy, sampleW * 0.26, sampleH * 0.275, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.94)";
  ctx.beginPath();
  ctx.ellipse(cx - sampleW * 0.09, cy - sampleW * 0.025, sampleW * 0.044, sampleH * 0.02, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + sampleW * 0.09, cy - sampleW * 0.025, sampleW * 0.044, sampleH * 0.02, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.72)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx, cy + sampleH * 0.025);
  ctx.lineTo(cx - sampleW * 0.025, cy + sampleH * 0.105);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy + sampleH * 0.165, sampleW * 0.11, 0.15, Math.PI - 0.15);
  ctx.stroke();
  ctx.fillStyle = "rgba(0,0,0,0.86)";
  ctx.beginPath();
  ctx.ellipse(cx, cy - sampleH * 0.2, sampleW * 0.28, sampleH * 0.12, 0, Math.PI, 0);
  ctx.fill();
  return imageDataToSamples(ctx.getImageData(0, 0, sampleW, sampleH), 0, {
    sampleW,
    sampleH,
    viewportAspect,
  });
}

function createGlyphAtlas() {
  const size = 512;
  const cell = size / 16;
  const glyphs = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$#@%&[]{}<>/\\\\|+-=*:.01";
  const canvas2d = document.createElement("canvas");
  canvas2d.width = size;
  canvas2d.height = size;
  const ctx = canvas2d.getContext("2d");
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "white";
  ctx.font = "24px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (let i = 0; i < 256; i += 1) {
    const x = (i % 16) * cell + cell / 2;
    const y = Math.floor(i / 16) * cell + cell / 2 + 1;
    ctx.fillText(glyphs[i % glyphs.length], x, y);
  }

  const texture = new THREE.CanvasTexture(canvas2d);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}
