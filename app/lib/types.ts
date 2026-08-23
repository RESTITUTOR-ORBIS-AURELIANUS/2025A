export type Vector3Tuple = readonly [x: number, y: number, z: number];

export type OcclusionMode = "center-line" | "target-volume";

export interface PhysicsConfig {
  /** Gravitational acceleration in m/s². */
  gravity: number;
  /** Effective smoke radius in metres. */
  smokeRadius: number;
  /** Vertical sinking speed of an exploded smoke cloud in m/s. */
  smokeSinkSpeed: number;
  /** Effective life of a smoke cloud in seconds. */
  smokeDuration: number;
}

export interface TargetConfig {
  falseTarget: Vector3Tuple;
  trueTarget: {
    /** Centre of the cylinder's bottom face, in metres. */
    center: Vector3Tuple;
    radius: number;
    height: number;
  };
}

export interface MissileConfig {
  id: string;
  initialPosition: Vector3Tuple;
  speed: number;
  color?: string;
}

export interface SmokeBombConfig {
  id: string;
  /** Absolute time at which the bomb leaves the drone, in seconds. */
  dropTime: number;
  /** Delay between release and explosion, in seconds. */
  fuseDelay: number;
}

export interface DroneConfig {
  id: string;
  initialPosition: Vector3Tuple;
  /** Heading in the x-y plane: 0° is +x and 90° is +y. */
  headingDeg: number;
  speed: number;
  color?: string;
  bombs: SmokeBombConfig[];
}

export interface SimulationConfig {
  duration: number;
  timeStep: number;
  occlusionMode: OcclusionMode;
  physics: PhysicsConfig;
  target: TargetConfig;
  missiles: MissileConfig[];
  drones: DroneConfig[];
  /** Metres-to-Three.js-units conversion. Defaults to 0.001. */
  visualScale?: number;
}

export interface OcclusionInterval {
  missileId: string;
  start: number;
  end: number;
  duration?: number;
  smokeBombIds?: string[];
}

export interface SimulationFrame {
  time: number;
  /** Compact representation used by the renderer when supplied. */
  occludedMissileIds?: string[];
  /** Alternative map representation for backend adapters. */
  occluded?: Record<string, boolean>;
  missiles?: Record<
    string,
    {
      position?: Vector3Tuple;
      occluded: boolean;
    }
  >;
}

export interface MissileSimulationResult {
  totalOcclusionTime: number;
  intervals: OcclusionInterval[];
}

export interface SimulationResult {
  duration: number;
  totalOcclusionTime: number;
  intervals: OcclusionInterval[];
  frames?: SimulationFrame[];
  missiles?: Record<string, MissileSimulationResult>;
}

export interface SceneOcclusionStatus {
  missileId: string;
  time: number;
  occluded: boolean;
  source: "frames" | "intervals" | "frontend-fallback";
}

export const DEFAULT_SIMULATION_CONFIG: SimulationConfig = {
  duration: 70,
  timeStep: 0.02,
  occlusionMode: "target-volume",
  physics: {
    gravity: 9.8,
    smokeRadius: 10,
    smokeSinkSpeed: 3,
    smokeDuration: 20,
  },
  target: {
    falseTarget: [0, 0, 0],
    trueTarget: {
      center: [0, 200, 0],
      radius: 7,
      height: 10,
    },
  },
  missiles: [
    { id: "M1", initialPosition: [20000, 0, 2000], speed: 300, color: "#f97316" },
    { id: "M2", initialPosition: [19000, 600, 2100], speed: 300, color: "#fb7185" },
    { id: "M3", initialPosition: [18000, -600, 1900], speed: 300, color: "#facc15" },
  ],
  drones: [
    {
      id: "FY1",
      initialPosition: [17800, 0, 1800],
      headingDeg: 180,
      speed: 120,
      color: "#60a5fa",
      bombs: [{ id: "FY1-B1", dropTime: 1.5, fuseDelay: 3.6 }],
    },
  ],
  visualScale: 0.001,
};
