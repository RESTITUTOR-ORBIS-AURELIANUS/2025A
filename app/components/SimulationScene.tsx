"use client";

import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import {
  bombDetonationTime,
  bombPosition,
  dronePosition,
  headingVelocity,
  missileImpactTime,
  missilePosition,
  resolveOcclusion,
  sampleOcclusionIntervals,
  smokeCloudPosition,
  totalIntervalDuration,
} from "@/app/lib/kinematics";
import type {
  SceneOcclusionStatus,
  SimulationConfig,
  SimulationResult,
  Vector3Tuple,
} from "@/app/lib/types";

export interface SimulationSceneProps {
  config: SimulationConfig;
  currentTime: number;
  selectedMissileId?: string;
  /** Authoritative backend output. Refined intervals drive the red view cone. */
  result?: SimulationResult | null;
  className?: string;
  style?: CSSProperties;
  onOcclusionChange?: (status: SceneOcclusionStatus) => void;
}

interface SceneObjects {
  missileMeshes: Map<string, THREE.Group>;
  droneMeshes: Map<string, THREE.Group>;
  bombMeshes: Map<string, THREE.Mesh>;
  smokeMeshes: Map<string, THREE.Mesh>;
  sightCone: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>;
  sightAxis: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
}

const UP = new THREE.Vector3(0, 1, 0);
const CYAN = new THREE.Color("#22d3ee");
const RED = new THREE.Color("#ef4444");

function bombKey(droneId: string, bombId: string): string {
  return `${droneId}:${bombId}`;
}

function toWorld(position: Vector3Tuple, scale: number): THREE.Vector3 {
  // Mathematical z is vertical; Three.js uses y as its vertical axis.
  return new THREE.Vector3(position[0] * scale, position[2] * scale, position[1] * scale);
}

function orientLocalYAxis(object: THREE.Object3D, direction: THREE.Vector3): void {
  if (direction.lengthSq() < 1e-12) return;
  object.quaternion.setFromUnitVectors(UP, direction.normalize());
}

function createTextSprite(text: string, color = "#e2e8f0"): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const context = canvas.getContext("2d");
  if (context) {
    context.font = "600 42px ui-sans-serif, system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineWidth = 8;
    context.strokeStyle = "rgba(2, 6, 23, 0.88)";
    context.strokeText(text, 128, 48);
    context.fillStyle = color;
    context.fillText(text, 128, 48);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }),
  );
  sprite.scale.set(0.65, 0.24, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function createMissile(color: string): THREE.Group {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    metalness: 0.36,
    emissive: new THREE.Color(color).multiplyScalar(0.1),
  });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.3, 12), material);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.15, 12), material);
  nose.position.y = 0.225;
  const finMaterial = new THREE.MeshStandardMaterial({ color: "#cbd5e1", roughness: 0.55 });
  const fins = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.075, 0.018), finMaterial);
  fins.position.y = -0.13;
  group.add(body, nose, fins);
  return group;
}

function createDrone(color: string): THREE.Group {
  const group = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.18 });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: "#172033", roughness: 0.68 });
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.36, 0.09), bodyMaterial);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.13, 10), bodyMaterial);
  nose.position.y = 0.245;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.09, 0.025), darkMaterial);
  wing.position.y = 0.015;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.075, 0.035), darkMaterial);
  tail.position.y = -0.145;
  group.add(fuselage, nose, wing, tail);
  return group;
}

function addTrajectory(
  scene: THREE.Scene,
  start: Vector3Tuple,
  end: Vector3Tuple,
  scale: number,
  color: string,
  opacity = 0.36,
): void {
  const geometry = new THREE.BufferGeometry().setFromPoints([toWorld(start, scale), toWorld(end, scale)]);
  const material = new THREE.LineDashedMaterial({
    color,
    transparent: true,
    opacity,
    dashSize: 0.22,
    gapSize: 0.12,
  });
  const line = new THREE.Line(geometry, material);
  line.computeLineDistances();
  scene.add(line);
}

function addAxes(scene: THREE.Scene): void {
  const axes: Array<[THREE.Vector3, number, string, string]> = [
    [new THREE.Vector3(1, 0, 0), 22, "#ef4444", "X"],
    [new THREE.Vector3(0, 0, 1), 3.5, "#22c55e", "Y"],
    [new THREE.Vector3(0, 1, 0), 3.5, "#3b82f6", "Z"],
  ];
  for (const [direction, axisLength, color, label] of axes) {
    const arrow = new THREE.ArrowHelper(direction, new THREE.Vector3(), axisLength, color, 0.22, 0.1);
    scene.add(arrow);
    const sprite = createTextSprite(label, color);
    sprite.position.copy(direction).multiplyScalar(axisLength + 0.28);
    scene.add(sprite);
  }
}

function disposeScene(scene: THREE.Scene): void {
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of materials) {
      const withMap = material as THREE.Material & { map?: THREE.Texture | null };
      withMap.map?.dispose();
      material.dispose();
    }
  });
  scene.clear();
}

export function SimulationScene({
  config,
  currentTime,
  selectedMissileId,
  result,
  className,
  style,
  onOcclusionChange,
}: SimulationSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const objectsRef = useRef<SceneObjects | null>(null);
  const selectedId = selectedMissileId ?? config.missiles[0]?.id ?? "";
  const clampedTime = Math.min(config.duration, Math.max(0, currentTime));
  const occlusion = useMemo(
    () => resolveOcclusion(config, result, selectedId, clampedTime),
    [clampedTime, config, result, selectedId],
  );
  const fallbackIntervals = useMemo(
    () => (result || !selectedId ? [] : sampleOcclusionIntervals(config, selectedId)),
    [config, result, selectedId],
  );
  const selectedIntervals = result
    ? result.missiles?.[selectedId]?.intervals ??
      result.intervals.filter((interval) => interval.missileId === selectedId)
    : fallbackIntervals;
  const totalOcclusion = result?.missiles?.[selectedId]?.totalOcclusionTime ??
    (result && result.intervals.every((interval) => interval.missileId !== selectedId)
      ? result.totalOcclusionTime
      : totalIntervalDuration(selectedIntervals));

  useEffect(() => {
    onOcclusionChange?.({
      missileId: selectedId,
      time: clampedTime,
      occluded: occlusion.occluded,
      source: occlusion.source,
    });
  }, [clampedTime, occlusion.occluded, occlusion.source, onOcclusionChange, selectedId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scale = config.visualScale ?? 0.001;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#07101f");
    scene.fog = new THREE.Fog("#07101f", 24, 42);

    const camera = new THREE.PerspectiveCamera(46, 1, 0.01, 120);
    camera.position.set(11, 8.5, 17);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.setAttribute("aria-label", "导弹、无人机和烟幕的三维仿真场景");
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.target.set(10, 0.8, 0);
    controls.minDistance = 2;
    controls.maxDistance = 44;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    const hemisphere = new THREE.HemisphereLight("#dbeafe", "#07101f", 1.65);
    const sun = new THREE.DirectionalLight("#ffffff", 2.3);
    sun.position.set(9, 16, 10);
    sun.castShadow = true;
    scene.add(hemisphere, sun);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 9),
      new THREE.MeshStandardMaterial({ color: "#0b1c2d", roughness: 0.96, metalness: 0.02 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(10, -0.012, 0);
    ground.receiveShadow = true;
    scene.add(ground);
    const grid = new THREE.GridHelper(26, 52, "#29516f", "#152f46");
    grid.position.x = 10;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    scene.add(grid);
    addAxes(scene);

    const falseTargetWorld = toWorld(config.target.falseTarget, scale);
    const falseTarget = new THREE.Group();
    const falseBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.18, 0.16, 6),
      new THREE.MeshStandardMaterial({ color: "#f59e0b", emissive: "#6b3200", roughness: 0.48 }),
    );
    falseBase.position.y = 0.08;
    falseTarget.position.copy(falseTargetWorld);
    falseTarget.add(falseBase);
    const falseLabel = createTextSprite("假目标", "#fbbf24");
    falseLabel.position.y = 0.34;
    falseTarget.add(falseLabel);
    scene.add(falseTarget);

    const targetRadius = Math.max(config.target.trueTarget.radius * scale, 0.14);
    const targetHeight = Math.max(config.target.trueTarget.height * scale, 0.24);
    const trueTarget = new THREE.Mesh(
      new THREE.CylinderGeometry(targetRadius, targetRadius, targetHeight, 32),
      new THREE.MeshStandardMaterial({ color: "#e2e8f0", roughness: 0.58, metalness: 0.28 }),
    );
    trueTarget.position.copy(toWorld(config.target.trueTarget.center, scale));
    trueTarget.position.y += targetHeight / 2;
    trueTarget.castShadow = true;
    const trueLabel = createTextSprite("真目标", "#f8fafc");
    trueLabel.position.y = targetHeight / 2 + 0.18;
    trueTarget.add(trueLabel);
    scene.add(trueTarget);

    const missileMeshes = new Map<string, THREE.Group>();
    for (const missile of config.missiles) {
      const color = missile.color ?? "#fb923c";
      const mesh = createMissile(color);
      const label = createTextSprite(missile.id, color);
      label.position.y = 0.38;
      mesh.add(label);
      scene.add(mesh);
      missileMeshes.set(missile.id, mesh);
      addTrajectory(scene, missile.initialPosition, config.target.falseTarget, scale, color, 0.48);
    }

    const droneMeshes = new Map<string, THREE.Group>();
    const bombMeshes = new Map<string, THREE.Mesh>();
    const smokeMeshes = new Map<string, THREE.Mesh>();
    for (const drone of config.drones) {
      const color = drone.color ?? "#60a5fa";
      const mesh = createDrone(color);
      const label = createTextSprite(drone.id, color);
      label.position.y = 0.4;
      mesh.add(label);
      scene.add(mesh);
      droneMeshes.set(drone.id, mesh);
      addTrajectory(scene, drone.initialPosition, dronePosition(drone, config.duration), scale, color, 0.28);

      for (const bomb of drone.bombs) {
        const key = bombKey(drone.id, bomb.id);
        const bombMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 12, 8),
          new THREE.MeshStandardMaterial({ color: "#e5e7eb", roughness: 0.38, metalness: 0.42 }),
        );
        bombMesh.visible = false;
        scene.add(bombMesh);
        bombMeshes.set(key, bombMesh);

        const smokeMesh = new THREE.Mesh(
          new THREE.SphereGeometry(Math.max(config.physics.smokeRadius * scale, 0.19), 24, 16),
          new THREE.MeshPhongMaterial({
            color: "#dbe4e8",
            emissive: "#34414a",
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
        );
        smokeMesh.visible = false;
        smokeMesh.renderOrder = 5;
        scene.add(smokeMesh);
        smokeMeshes.set(key, smokeMesh);
      }
    }

    const sightMaterial = new THREE.MeshBasicMaterial({
      color: CYAN,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sightCone = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 48, 1, true), sightMaterial);
    sightCone.renderOrder = 2;
    scene.add(sightCone);
    const sightAxis = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.75 }),
    );
    sightAxis.renderOrder = 3;
    scene.add(sightAxis);

    objectsRef.current = {
      missileMeshes,
      droneMeshes,
      bombMeshes,
      smokeMeshes,
      sightCone,
      sightAxis,
    };

    const resize = () => {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    let animationFrame = 0;
    const render = () => {
      controls.update();
      renderer.render(scene, camera);
      animationFrame = window.requestAnimationFrame(render);
    };
    render();

    return () => {
      objectsRef.current = null;
      window.cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      controls.dispose();
      disposeScene(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === container) container.removeChild(renderer.domElement);
    };
  }, [config]);

  useEffect(() => {
    const objects = objectsRef.current;
    if (!objects) return;
    const scale = config.visualScale ?? 0.001;

    for (const missile of config.missiles) {
      const mesh = objects.missileMeshes.get(missile.id);
      if (!mesh) continue;
      const impactTime = missileImpactTime(missile, config.target.falseTarget);
      mesh.visible = clampedTime <= impactTime;
      const position = missilePosition(missile, clampedTime, config.target.falseTarget);
      mesh.position.copy(toWorld(position, scale));
      const target = toWorld(config.target.falseTarget, scale);
      orientLocalYAxis(mesh, target.sub(mesh.position));
    }

    for (const drone of config.drones) {
      const droneMesh = objects.droneMeshes.get(drone.id);
      if (droneMesh) {
        droneMesh.position.copy(toWorld(dronePosition(drone, clampedTime), scale));
        orientLocalYAxis(droneMesh, toWorld(headingVelocity(drone), 1));
      }

      for (const bomb of drone.bombs) {
        const key = bombKey(drone.id, bomb.id);
        const bombMesh = objects.bombMeshes.get(key);
        const smokeMesh = objects.smokeMeshes.get(key);
        const detonationTime = bombDetonationTime(bomb);
        const released = clampedTime >= bomb.dropTime && clampedTime < detonationTime;
        const fallingPosition = released
          ? bombPosition(drone, bomb, clampedTime, config.physics.gravity)
          : null;
        if (bombMesh) {
          bombMesh.visible = Boolean(fallingPosition && fallingPosition[2] >= 0);
          if (fallingPosition) bombMesh.position.copy(toWorld(fallingPosition, scale));
        }

        const cloudPosition = smokeCloudPosition(drone, bomb, clampedTime, config);
        if (smokeMesh) {
          smokeMesh.visible = cloudPosition !== null;
          if (cloudPosition) {
            smokeMesh.position.copy(toWorld(cloudPosition, scale));
            const age = clampedTime - detonationTime;
            const pulse = 1 + 0.035 * Math.sin(age * 3.4);
            smokeMesh.scale.setScalar(pulse);
            (smokeMesh.material as THREE.MeshPhongMaterial).opacity =
              0.36 + 0.16 * Math.max(0, 1 - age / config.physics.smokeDuration);
          }
        }
      }
    }

    const selectedMissile = config.missiles.find((missile) => missile.id === selectedId);
    const beforeImpact = selectedMissile
      ? clampedTime <= missileImpactTime(selectedMissile, config.target.falseTarget)
      : false;
    objects.sightCone.visible = Boolean(selectedMissile && beforeImpact);
    objects.sightAxis.visible = Boolean(selectedMissile && beforeImpact);
    if (selectedMissile && beforeImpact) {
      const missileWorld = toWorld(
        missilePosition(selectedMissile, clampedTime, config.target.falseTarget),
        scale,
      );
      const targetCentre: Vector3Tuple = [
        config.target.trueTarget.center[0],
        config.target.trueTarget.center[1],
        config.target.trueTarget.center[2] + config.target.trueTarget.height / 2,
      ];
      const targetWorld = toWorld(targetCentre, scale);
      const directionToMissile = missileWorld.clone().sub(targetWorld);
      const viewLength = directionToMissile.length();
      const visualTargetRadius = Math.max(
        Math.hypot(config.target.trueTarget.radius, config.target.trueTarget.height / 2) * scale,
        0.18,
      );
      objects.sightCone.position.copy(missileWorld).add(targetWorld).multiplyScalar(0.5);
      orientLocalYAxis(objects.sightCone, directionToMissile);
      objects.sightCone.scale.set(visualTargetRadius, viewLength, visualTargetRadius);
      const color = occlusion.occluded ? RED : CYAN;
      objects.sightCone.material.color.copy(color);
      objects.sightCone.material.opacity = occlusion.occluded ? 0.29 : 0.13;
      objects.sightAxis.material.color.copy(color);
      objects.sightAxis.geometry.setFromPoints([missileWorld, targetWorld]);
    }
  }, [clampedTime, config, occlusion.occluded, selectedId]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        position: "relative",
        width: "100%",
        minHeight: 480,
        overflow: "hidden",
        borderRadius: 18,
        background: "#07101f",
        ...style,
      }}
    >
      <div
        aria-live="polite"
        style={{
          position: "absolute",
          zIndex: 10,
          top: 14,
          left: 14,
          display: "flex",
          alignItems: "center",
          gap: 9,
          padding: "8px 11px",
          border: "1px solid rgba(148, 163, 184, 0.22)",
          borderRadius: 10,
          background: "rgba(4, 12, 25, 0.78)",
          color: "#e2e8f0",
          font: "500 12px/1.35 ui-sans-serif, system-ui, sans-serif",
          pointerEvents: "none",
          backdropFilter: "blur(8px)",
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: occlusion.occluded ? "#ef4444" : "#22d3ee",
            boxShadow: `0 0 10px ${occlusion.occluded ? "#ef4444" : "#22d3ee"}`,
          }}
        />
        <span>
          {selectedId || "未选择导弹"} · {occlusion.occluded ? "视野已遮挡" : "视野可见"} · 累计{" "}
          {totalOcclusion.toFixed(2)} s
        </span>
      </div>
      <div
        style={{
          position: "absolute",
          zIndex: 10,
          right: 14,
          bottom: 12,
          color: "rgba(203, 213, 225, 0.72)",
          font: "500 11px/1.4 ui-sans-serif, system-ui, sans-serif",
          pointerEvents: "none",
        }}
      >
        拖动旋转 · 滚轮缩放 · Z 轴向上
      </div>
    </div>
  );
}

export default SimulationScene;
