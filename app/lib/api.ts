import type {
  SimulationConfig,
  SimulationResult,
  Vector3Tuple,
} from "./types";

export interface ApiVec3 {
  x: number;
  y: number;
  z: number;
}

export interface ApiTarget {
  id: string;
  base_center: ApiVec3;
  radius: number;
  height: number;
  radial_samples: number;
  vertical_samples: number;
}

export interface ApiMissile {
  id: string;
  initial_position: ApiVec3;
  speed: number;
  target_point: ApiVec3;
}

export interface ApiDrone {
  id: string;
  initial_position: ApiVec3;
  speed: number;
  heading_deg: number;
}

export interface ApiSmokeBomb {
  id: string;
  drone_id: string;
  release_time: number;
  fuse_delay: number;
  cloud_radius: number;
  cloud_duration: number;
  sink_speed: number;
}

export interface ApiScenario {
  duration: number;
  time_step: number;
  refinement_tolerance: number;
  occlusion_mode: "full" | "partial";
  gravity: number;
  target: ApiTarget;
  missiles: ApiMissile[];
  drones: ApiDrone[];
  smoke_bombs: ApiSmokeBomb[];
}

export interface ApiSmokeBombEvent {
  smoke_bomb_id: string;
  drone_id: string;
  release_time: number;
  detonation_time: number;
  active_until: number;
  drop_point: ApiVec3;
  detonation_point: ApiVec3;
}

export interface ApiOcclusionInterval {
  start: number;
  end: number;
  duration: number;
  blocking_smoke_ids: string[];
}

export interface ApiMissileOcclusionResult {
  missile_id: string;
  impact_time: number;
  intervals: ApiOcclusionInterval[];
  total_duration: number;
}

export interface ApiSimulationFrame {
  time: number;
  missiles: Array<{ id: string; position: ApiVec3; active: boolean }>;
  drones: Array<{ id: string; position: ApiVec3 }>;
  smoke_bombs: Array<{
    id: string;
    position: ApiVec3;
    phase: "attached" | "falling" | "cloud" | "expired";
    cloud_radius: number | null;
  }>;
  occlusions: Array<{
    missile_id: string;
    blocked: boolean;
    status: "none" | "partial" | "full";
    occluded_sample_count: number;
    total_sample_count: number;
    occlusion_ratio: number;
    blocking_smoke_ids: string[];
  }>;
}

export interface ApiSimulationResponse {
  duration: number;
  time_step: number;
  occlusion_mode: "full" | "partial";
  target_samples: ApiVec3[];
  smoke_bomb_events: ApiSmokeBombEvent[];
  occlusion_by_missile: Record<string, ApiMissileOcclusionResult>;
  frames: ApiSimulationFrame[];
}

export const FALLBACK_API_SCENARIO: ApiScenario = {
  duration: 67,
  time_step: 0.05,
  refinement_tolerance: 0.0001,
  occlusion_mode: "full",
  gravity: 9.8,
  target: {
    id: "real-target",
    base_center: { x: 0, y: 200, z: 0 },
    radius: 7,
    height: 10,
    radial_samples: 24,
    vertical_samples: 3,
  },
  missiles: [
    { id: "M1", initial_position: { x: 20000, y: 0, z: 2000 }, speed: 300, target_point: { x: 0, y: 0, z: 0 } },
    { id: "M2", initial_position: { x: 19000, y: 600, z: 2100 }, speed: 300, target_point: { x: 0, y: 0, z: 0 } },
    { id: "M3", initial_position: { x: 18000, y: -600, z: 1900 }, speed: 300, target_point: { x: 0, y: 0, z: 0 } },
  ],
  drones: [
    { id: "FY1", initial_position: { x: 17800, y: 0, z: 1800 }, speed: 120, heading_deg: 180 },
    { id: "FY2", initial_position: { x: 12000, y: 1400, z: 1400 }, speed: 100, heading_deg: 180 },
    { id: "FY3", initial_position: { x: 6000, y: -3000, z: 700 }, speed: 100, heading_deg: 180 },
    { id: "FY4", initial_position: { x: 11000, y: 2000, z: 1800 }, speed: 100, heading_deg: 180 },
    { id: "FY5", initial_position: { x: 13000, y: -2000, z: 1300 }, speed: 100, heading_deg: 180 },
  ],
  smoke_bombs: [
    {
      id: "FY1-S1",
      drone_id: "FY1",
      release_time: 1.5,
      fuse_delay: 3.6,
      cloud_radius: 10,
      cloud_duration: 20,
      sink_speed: 3,
    },
  ],
};

const API_BASE_URL =
  process.env.NEXT_PUBLIC_SIM_API_URL?.replace(/\/$/, "") ??
  (process.env.NODE_ENV === "development"
    ? "http://127.0.0.1:8000"
    : "/A_sim");

function tuple(vector: ApiVec3): Vector3Tuple {
  return [vector.x, vector.y, vector.z];
}

export function toSceneConfig(scenario: ApiScenario): SimulationConfig {
  const representativeBomb = scenario.smoke_bombs[0];
  const missileColors = ["#ff7a59", "#ffb454", "#ff5f7c"];
  const droneColors = ["#52d6ff", "#7dd3fc", "#6ee7b7", "#a7f3d0", "#93c5fd"];

  return {
    duration: scenario.duration,
    timeStep: scenario.time_step,
    occlusionMode: "target-volume",
    physics: {
      gravity: scenario.gravity,
      smokeRadius: representativeBomb?.cloud_radius ?? 10,
      smokeSinkSpeed: representativeBomb?.sink_speed ?? 3,
      smokeDuration: representativeBomb?.cloud_duration ?? 20,
    },
    target: {
      falseTarget: tuple(scenario.missiles[0]?.target_point ?? { x: 0, y: 0, z: 0 }),
      trueTarget: {
        center: tuple(scenario.target.base_center),
        radius: scenario.target.radius,
        height: scenario.target.height,
      },
    },
    missiles: scenario.missiles.map((missile, index) => ({
      id: missile.id,
      initialPosition: tuple(missile.initial_position),
      speed: missile.speed,
      color: missileColors[index % missileColors.length],
    })),
    drones: scenario.drones.map((drone, index) => ({
      id: drone.id,
      initialPosition: tuple(drone.initial_position),
      speed: drone.speed,
      headingDeg: drone.heading_deg,
      color: droneColors[index % droneColors.length],
      bombs: scenario.smoke_bombs
        .filter((bomb) => bomb.drone_id === drone.id)
        .map((bomb) => ({
          id: bomb.id,
          dropTime: bomb.release_time,
          fuseDelay: bomb.fuse_delay,
        })),
    })),
    visualScale: 0.001,
  };
}

export function toSceneResult(response: ApiSimulationResponse): SimulationResult {
  const intervals = Object.values(response.occlusion_by_missile).flatMap((missile) =>
    missile.intervals.map((interval) => ({
      missileId: missile.missile_id,
      start: interval.start,
      end: interval.end,
      duration: interval.duration,
      smokeBombIds: interval.blocking_smoke_ids,
    })),
  );
  const missiles = Object.fromEntries(
    Object.values(response.occlusion_by_missile).map((missile) => [
      missile.missile_id,
      {
        totalOcclusionTime: missile.total_duration,
        intervals: intervals.filter((interval) => interval.missileId === missile.missile_id),
      },
    ]),
  );

  return {
    duration: response.duration,
    totalOcclusionTime: Object.values(response.occlusion_by_missile).reduce(
      (sum, missile) => sum + missile.total_duration,
      0,
    ),
    intervals,
    frames: response.frames.map((frame) => ({
      time: frame.time,
      occludedMissileIds: frame.occlusions
        .filter((occlusion) => occlusion.blocked)
        .map((occlusion) => occlusion.missile_id),
    })),
    missiles,
  };
}

async function parseOrThrow<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;

  let message = `请求失败（HTTP ${response.status}）`;
  try {
    const payload = (await response.json()) as { detail?: unknown };
    if (typeof payload.detail === "string") message = payload.detail;
    else if (payload.detail) message = JSON.stringify(payload.detail);
  } catch {
    // Keep the HTTP fallback when the server did not return JSON.
  }
  throw new Error(message);
}

export async function fetchDefaultScenario(signal?: AbortSignal): Promise<ApiScenario> {
  const response = await fetch(`${API_BASE_URL}/api/default-scenario`, { signal });
  return parseOrThrow<ApiScenario>(response);
}

export async function simulateScenario(
  scenario: ApiScenario,
  signal?: AbortSignal,
): Promise<ApiSimulationResponse> {
  const response = await fetch(`${API_BASE_URL}/api/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scenario),
    signal,
  });
  return parseOrThrow<ApiSimulationResponse>(response);
}

export function simulationApiUrl(): string {
  return API_BASE_URL;
}
