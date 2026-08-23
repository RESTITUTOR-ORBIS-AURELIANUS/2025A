import type {
  DroneConfig,
  MissileConfig,
  OcclusionInterval,
  SimulationConfig,
  SimulationResult,
  SmokeBombConfig,
  Vector3Tuple,
} from "./types";

const EPSILON = 1e-9;

export function add(a: Vector3Tuple, b: Vector3Tuple): Vector3Tuple {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subtract(a: Vector3Tuple, b: Vector3Tuple): Vector3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function multiply(vector: Vector3Tuple, scalar: number): Vector3Tuple {
  return [vector[0] * scalar, vector[1] * scalar, vector[2] * scalar];
}

export function dot(a: Vector3Tuple, b: Vector3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function length(vector: Vector3Tuple): number {
  return Math.sqrt(dot(vector, vector));
}

export function normalize(vector: Vector3Tuple): Vector3Tuple {
  const magnitude = length(vector);
  return magnitude <= EPSILON ? [0, 0, 0] : multiply(vector, 1 / magnitude);
}

export function distance(a: Vector3Tuple, b: Vector3Tuple): number {
  return length(subtract(a, b));
}

export function headingVelocity(drone: DroneConfig): Vector3Tuple {
  const headingRad = (drone.headingDeg * Math.PI) / 180;
  return [drone.speed * Math.cos(headingRad), drone.speed * Math.sin(headingRad), 0];
}

export function missileImpactTime(missile: MissileConfig, falseTarget: Vector3Tuple): number {
  return missile.speed > 0 ? distance(missile.initialPosition, falseTarget) / missile.speed : 0;
}

export function missilePosition(
  missile: MissileConfig,
  time: number,
  falseTarget: Vector3Tuple,
): Vector3Tuple {
  const displacement = subtract(falseTarget, missile.initialPosition);
  const flightDistance = length(displacement);
  if (flightDistance <= EPSILON || missile.speed <= 0) return falseTarget;

  const travelled = Math.min(Math.max(time, 0) * missile.speed, flightDistance);
  return add(missile.initialPosition, multiply(displacement, travelled / flightDistance));
}

export function dronePosition(drone: DroneConfig, time: number): Vector3Tuple {
  return add(drone.initialPosition, multiply(headingVelocity(drone), Math.max(time, 0)));
}

export function bombDetonationTime(bomb: SmokeBombConfig): number {
  return bomb.dropTime + Math.max(0, bomb.fuseDelay);
}

export function bombPosition(
  drone: DroneConfig,
  bomb: SmokeBombConfig,
  time: number,
  gravity: number,
): Vector3Tuple {
  const releasePosition = dronePosition(drone, bomb.dropTime);
  const elapsed = Math.max(0, time - bomb.dropTime);
  const horizontal = multiply(headingVelocity(drone), elapsed);
  return add(add(releasePosition, horizontal), [0, 0, -0.5 * gravity * elapsed * elapsed]);
}

export function smokeCloudPosition(
  drone: DroneConfig,
  bomb: SmokeBombConfig,
  time: number,
  config: SimulationConfig,
): Vector3Tuple | null {
  const detonationTime = bombDetonationTime(bomb);
  const age = time - detonationTime;
  if (age < 0 || age > config.physics.smokeDuration) return null;

  const detonationPosition = bombPosition(
    drone,
    bomb,
    detonationTime,
    config.physics.gravity,
  );
  // A bomb which reaches below the ground before its fuse expires is invalid.
  if (detonationPosition[2] < 0) return null;
  return add(detonationPosition, [0, 0, -config.physics.smokeSinkSpeed * age]);
}

export function distanceToSegment(point: Vector3Tuple, start: Vector3Tuple, end: Vector3Tuple): number {
  const segment = subtract(end, start);
  const segmentLengthSquared = dot(segment, segment);
  if (segmentLengthSquared <= EPSILON) return distance(point, start);
  const projection = Math.min(1, Math.max(0, dot(subtract(point, start), segment) / segmentLengthSquared));
  return distance(point, add(start, multiply(segment, projection)));
}

/**
 * Tests a smoke sphere against the finite cone spanning the missile and the
 * cylindrical target's bounding circle. This deliberately detects any visual
 * interception; authoritative backend intervals can replace this fallback.
 */
export function sphereIntersectsSightCone(
  apex: Vector3Tuple,
  targetCenter: Vector3Tuple,
  targetRadius: number,
  smokeCenter: Vector3Tuple,
  smokeRadius: number,
): boolean {
  const axis = subtract(targetCenter, apex);
  const axisLength = length(axis);
  if (axisLength <= EPSILON) return false;

  const axisDirection = multiply(axis, 1 / axisLength);
  const apexToSmoke = subtract(smokeCenter, apex);
  const alongAxis = dot(apexToSmoke, axisDirection);
  if (alongAxis < -smokeRadius || alongAxis > axisLength + smokeRadius) return false;

  const clampedAxisDistance = Math.min(axisLength, Math.max(0, alongAxis));
  const closestAxisPoint = add(apex, multiply(axisDirection, clampedAxisDistance));
  const radialDistance = distance(smokeCenter, closestAxisPoint);
  const coneRadius = targetRadius * (clampedAxisDistance / axisLength);
  return radialDistance <= coneRadius + smokeRadius;
}

export function isMissileOccludedLocally(
  config: SimulationConfig,
  missileId: string,
  time: number,
): boolean {
  const missile = config.missiles.find((item) => item.id === missileId);
  if (!missile || time < 0 || time > missileImpactTime(missile, config.target.falseTarget)) return false;

  const missileAtTime = missilePosition(missile, time, config.target.falseTarget);
  const trueTargetCenter: Vector3Tuple = [
    config.target.trueTarget.center[0],
    config.target.trueTarget.center[1],
    config.target.trueTarget.center[2] + config.target.trueTarget.height / 2,
  ];
  const targetBoundingRadius = Math.hypot(
    config.target.trueTarget.radius,
    config.target.trueTarget.height / 2,
  );

  return config.drones.some((drone) =>
    drone.bombs.some((bomb) => {
      const cloud = smokeCloudPosition(drone, bomb, time, config);
      if (!cloud) return false;
      if (config.occlusionMode === "center-line") {
        return distanceToSegment(cloud, missileAtTime, trueTargetCenter) <= config.physics.smokeRadius;
      }
      return sphereIntersectsSightCone(
        missileAtTime,
        trueTargetCenter,
        targetBoundingRadius,
        cloud,
        config.physics.smokeRadius,
      );
    }),
  );
}

function frameOcclusion(
  result: SimulationResult,
  missileId: string,
  time: number,
): boolean | undefined {
  if (!result.frames?.length) return undefined;

  let low = 0;
  let high = result.frames.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (result.frames[middle].time < time) low = middle + 1;
    else high = middle;
  }
  const right = result.frames[low];
  const left = result.frames[Math.max(0, low - 1)];
  const frame = Math.abs(left.time - time) <= Math.abs(right.time - time) ? left : right;

  if (frame.occludedMissileIds) return frame.occludedMissileIds.includes(missileId);
  if (frame.occluded && missileId in frame.occluded) return frame.occluded[missileId];
  if (frame.missiles?.[missileId]) return frame.missiles[missileId].occluded;
  return undefined;
}

function intervalOcclusion(
  intervals: OcclusionInterval[],
  missileId: string,
  time: number,
): boolean {
  return intervals.some(
    (interval) =>
      interval.missileId === missileId && time >= interval.start - EPSILON && time <= interval.end + EPSILON,
  );
}

export function resolveOcclusion(
  config: SimulationConfig,
  result: SimulationResult | null | undefined,
  missileId: string,
  time: number,
): { occluded: boolean; source: "frames" | "intervals" | "frontend-fallback" } {
  if (result) {
    const missileResult = result.missiles?.[missileId];
    if (missileResult) {
      return {
        occluded: intervalOcclusion(missileResult.intervals, missileId, time),
        source: "intervals",
      };
    }

    const fromFrame = frameOcclusion(result, missileId, time);
    if (fromFrame !== undefined) return { occluded: fromFrame, source: "frames" };

    return {
      occluded: intervalOcclusion(result.intervals, missileId, time),
      source: "intervals",
    };
  }
  return {
    occluded: isMissileOccludedLocally(config, missileId, time),
    source: "frontend-fallback",
  };
}

export function sampleOcclusionIntervals(
  config: SimulationConfig,
  missileId: string,
): OcclusionInterval[] {
  const step = Math.max(0.005, config.timeStep);
  const missile = config.missiles.find((item) => item.id === missileId);
  const endTime = missile
    ? Math.min(config.duration, missileImpactTime(missile, config.target.falseTarget))
    : config.duration;
  const intervals: OcclusionInterval[] = [];
  let intervalStart: number | null = null;

  for (let time = 0; time <= endTime + step / 2; time += step) {
    const sampleTime = Math.min(time, endTime);
    const occluded = isMissileOccludedLocally(config, missileId, sampleTime);
    if (occluded && intervalStart === null) intervalStart = sampleTime;
    if (!occluded && intervalStart !== null) {
      const end = Math.max(intervalStart, sampleTime - step);
      intervals.push({ missileId, start: intervalStart, end, duration: end - intervalStart });
      intervalStart = null;
    }
  }

  if (intervalStart !== null) {
    intervals.push({
      missileId,
      start: intervalStart,
      end: endTime,
      duration: endTime - intervalStart,
    });
  }
  return intervals;
}

export function totalIntervalDuration(intervals: OcclusionInterval[]): number {
  if (!intervals.length) return 0;
  const sorted = intervals
    .map((interval) => ({ start: interval.start, end: interval.end }))
    .sort((a, b) => a.start - b.start);
  let total = 0;
  let start = sorted[0].start;
  let end = sorted[0].end;

  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].start <= end) end = Math.max(end, sorted[index].end);
    else {
      total += Math.max(0, end - start);
      start = sorted[index].start;
      end = sorted[index].end;
    }
  }
  return total + Math.max(0, end - start);
}
