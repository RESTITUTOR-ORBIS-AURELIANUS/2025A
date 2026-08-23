"""Deterministic kinematics and line-of-sight occlusion calculations."""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable

from .models import (
    Drone,
    Missile,
    MissileOcclusionResult,
    MissileState,
    OcclusionInterval,
    OcclusionState,
    SimulationFrame,
    SimulationResponse,
    SimulationScenario,
    SmokeBomb,
    SmokeBombEvent,
    SmokeBombState,
    TargetCylinder,
    TimedObjectState,
    Vec3,
)

Vector = tuple[float, float, float]


def _tuple(vector: Vec3) -> Vector:
    return (vector.x, vector.y, vector.z)


def _vec3(vector: Vector) -> Vec3:
    return Vec3(x=vector[0], y=vector[1], z=vector[2])


def _add(left: Vector, right: Vector) -> Vector:
    return (left[0] + right[0], left[1] + right[1], left[2] + right[2])


def _subtract(left: Vector, right: Vector) -> Vector:
    return (left[0] - right[0], left[1] - right[1], left[2] - right[2])


def _scale(vector: Vector, scalar: float) -> Vector:
    return (vector[0] * scalar, vector[1] * scalar, vector[2] * scalar)


def _dot(left: Vector, right: Vector) -> float:
    return left[0] * right[0] + left[1] * right[1] + left[2] * right[2]


def _norm(vector: Vector) -> float:
    return math.sqrt(_dot(vector, vector))


def drone_velocity(drone: Drone) -> Vector:
    angle = math.radians(drone.heading_deg)
    return (drone.speed * math.cos(angle), drone.speed * math.sin(angle), 0.0)


def drone_position(drone: Drone, time: float) -> Vector:
    return _add(_tuple(drone.initial_position), _scale(drone_velocity(drone), time))


def missile_impact_time(missile: Missile) -> float:
    displacement = _subtract(_tuple(missile.target_point), _tuple(missile.initial_position))
    return _norm(displacement) / missile.speed


def missile_position(missile: Missile, time: float) -> tuple[Vector, bool]:
    start = _tuple(missile.initial_position)
    destination = _tuple(missile.target_point)
    displacement = _subtract(destination, start)
    distance = _norm(displacement)
    impact_time = distance / missile.speed
    if time >= impact_time:
        return destination, False
    direction = _scale(displacement, 1.0 / distance)
    return _add(start, _scale(direction, missile.speed * max(time, 0.0))), True


def smoke_bomb_event(
    bomb: SmokeBomb, drone: Drone, gravity: float
) -> SmokeBombEvent:
    release_point = drone_position(drone, bomb.release_time)
    velocity = drone_velocity(drone)
    horizontal_displacement = _scale(velocity, bomb.fuse_delay)
    detonation_point = _add(release_point, horizontal_displacement)
    detonation_point = (
        detonation_point[0],
        detonation_point[1],
        release_point[2] - 0.5 * gravity * bomb.fuse_delay * bomb.fuse_delay,
    )
    detonation_time = bomb.release_time + bomb.fuse_delay
    return SmokeBombEvent(
        smoke_bomb_id=bomb.id,
        drone_id=bomb.drone_id,
        release_time=bomb.release_time,
        detonation_time=detonation_time,
        active_until=detonation_time + bomb.cloud_duration,
        drop_point=_vec3(release_point),
        detonation_point=_vec3(detonation_point),
    )


def smoke_bomb_state(
    bomb: SmokeBomb,
    drone: Drone,
    event: SmokeBombEvent,
    gravity: float,
    time: float,
) -> SmokeBombState:
    if time < bomb.release_time:
        return SmokeBombState(
            id=bomb.id,
            position=_vec3(drone_position(drone, time)),
            phase="attached",
        )

    if time < event.detonation_time:
        elapsed = time - bomb.release_time
        release_point = _tuple(event.drop_point)
        position = _add(release_point, _scale(drone_velocity(drone), elapsed))
        position = (
            position[0],
            position[1],
            release_point[2] - 0.5 * gravity * elapsed * elapsed,
        )
        return SmokeBombState(id=bomb.id, position=_vec3(position), phase="falling")

    cloud_elapsed = min(
        max(time - event.detonation_time, 0.0), bomb.cloud_duration
    )
    detonation_point = _tuple(event.detonation_point)
    cloud_center = (
        detonation_point[0],
        detonation_point[1],
        detonation_point[2] - bomb.sink_speed * cloud_elapsed,
    )
    if time <= event.active_until:
        return SmokeBombState(
            id=bomb.id,
            position=_vec3(cloud_center),
            phase="cloud",
            cloud_radius=bomb.cloud_radius,
        )
    return SmokeBombState(id=bomb.id, position=_vec3(cloud_center), phase="expired")


def sample_target(target: TargetCylinder) -> list[Vector]:
    """Sample the cylinder boundary and its vertical axis.

    Circumference samples at multiple heights describe the side silhouette.
    Concentric rings cover the top and bottom caps, and axis points represent
    the interior.  The returned coverage is a sample ratio, not an exact area
    integral.
    """

    center = _tuple(target.base_center)
    points: list[Vector] = []
    for level in range(target.vertical_samples):
        fraction = level / (target.vertical_samples - 1)
        z = center[2] + target.height * fraction
        for index in range(target.radial_samples):
            angle = 2.0 * math.pi * index / target.radial_samples
            points.append(
                (
                    center[0] + target.radius * math.cos(angle),
                    center[1] + target.radius * math.sin(angle),
                    z,
                )
            )
        points.append((center[0], center[1], z))

    for z in (center[2], center[2] + target.height):
        for ring in range(1, target.vertical_samples):
            radius = target.radius * ring / target.vertical_samples
            for index in range(target.radial_samples):
                angle = 2.0 * math.pi * index / target.radial_samples
                points.append(
                    (
                        center[0] + radius * math.cos(angle),
                        center[1] + radius * math.sin(angle),
                        z,
                    )
                )
    return points


def _distance_squared_to_segment(point: Vector, start: Vector, end: Vector) -> float:
    segment = _subtract(end, start)
    length_squared = _dot(segment, segment)
    if length_squared <= 1e-18:
        delta = _subtract(point, start)
        return _dot(delta, delta)
    projection = _dot(_subtract(point, start), segment) / length_squared
    projection = min(1.0, max(0.0, projection))
    closest = _add(start, _scale(segment, projection))
    delta = _subtract(point, closest)
    return _dot(delta, delta)


def _active_clouds(
    scenario: SimulationScenario,
    time: float,
    events: dict[str, SmokeBombEvent],
) -> list[tuple[str, Vector, float]]:
    clouds: list[tuple[str, Vector, float]] = []
    for bomb in scenario.smoke_bombs:
        event = events[bomb.id]
        if event.detonation_time <= time <= event.active_until:
            elapsed = time - event.detonation_time
            detonation_point = _tuple(event.detonation_point)
            center = (
                detonation_point[0],
                detonation_point[1],
                detonation_point[2] - bomb.sink_speed * elapsed,
            )
            clouds.append((bomb.id, center, bomb.cloud_radius))
    return clouds


def evaluate_occlusion(
    scenario: SimulationScenario,
    missile: Missile,
    time: float,
    target_samples: list[Vector],
    events: dict[str, SmokeBombEvent],
) -> OcclusionState:
    missile_location, missile_active = missile_position(missile, time)
    total = len(target_samples)
    if not missile_active:
        return OcclusionState(
            missile_id=missile.id,
            blocked=False,
            status="none",
            occluded_sample_count=0,
            total_sample_count=total,
            occlusion_ratio=0.0,
            blocking_smoke_ids=[],
        )

    clouds = _active_clouds(scenario, time, events)
    if not clouds:
        return OcclusionState(
            missile_id=missile.id,
            blocked=False,
            status="none",
            occluded_sample_count=0,
            total_sample_count=total,
            occlusion_ratio=0.0,
            blocking_smoke_ids=[],
        )

    blocked_count = 0
    contributing: set[str] = set()
    for target_point in target_samples:
        sample_blockers: list[str] = []
        for smoke_id, cloud_center, radius in clouds:
            distance_squared = _distance_squared_to_segment(
                cloud_center, missile_location, target_point
            )
            if distance_squared <= radius * radius + 1e-9:
                sample_blockers.append(smoke_id)
        if sample_blockers:
            blocked_count += 1
            contributing.update(sample_blockers)

    if blocked_count == 0:
        status = "none"
    elif blocked_count == total:
        status = "full"
    else:
        status = "partial"
    blocked = status == "full" if scenario.occlusion_mode == "full" else status != "none"
    bomb_order = {bomb.id: index for index, bomb in enumerate(scenario.smoke_bombs)}
    blocking_ids = sorted(contributing, key=bomb_order.__getitem__)
    return OcclusionState(
        missile_id=missile.id,
        blocked=blocked,
        status=status,
        occluded_sample_count=blocked_count,
        total_sample_count=total,
        occlusion_ratio=blocked_count / total,
        blocking_smoke_ids=blocking_ids,
    )


def _time_grid(duration: float, step: float, extra_times: Iterable[float]) -> list[float]:
    count = int(math.floor(duration / step))
    values = {round(index * step, 10) for index in range(count + 1)}
    values.add(round(duration, 10))
    for time in extra_times:
        if 0.0 <= time <= duration:
            values.add(round(time, 10))
    return sorted(values)


def _refine_transition(
    predicate: Callable[[float], bool],
    left: float,
    right: float,
    left_value: bool,
    tolerance: float,
) -> float:
    while right - left > tolerance:
        middle = (left + right) / 2.0
        if predicate(middle) == left_value:
            left = middle
        else:
            right = middle
    return (left + right) / 2.0


def _occlusion_intervals(
    scenario: SimulationScenario,
    missile: Missile,
    target_samples: list[Vector],
    events: dict[str, SmokeBombEvent],
    event_times: list[float],
) -> list[OcclusionInterval]:
    # Interval detection is deliberately capped at 0.02 s, independently of
    # the (usually coarser) animation frame rate. Boundary bisection then
    # refines every observed transition to refinement_tolerance.
    scan_step = min(scenario.time_step, 0.02)
    times = _time_grid(scenario.duration, scan_step, event_times)
    states = [
        evaluate_occlusion(scenario, missile, time, target_samples, events)
        for time in times
    ]
    bomb_order = {bomb.id: index for index, bomb in enumerate(scenario.smoke_bombs)}

    def ordered_smoke_ids(values: set[str]) -> list[str]:
        return sorted(values, key=bomb_order.__getitem__)

    def predicate(time: float) -> bool:
        return evaluate_occlusion(
            scenario, missile, time, target_samples, events
        ).blocked

    intervals: list[OcclusionInterval] = []
    start: float | None = times[0] if states[0].blocked else None
    contributors: set[str] = set(states[0].blocking_smoke_ids if states[0].blocked else [])

    for index in range(1, len(times)):
        previous = states[index - 1]
        current = states[index]
        if current.blocked:
            contributors.update(current.blocking_smoke_ids)
        if previous.blocked == current.blocked:
            continue

        boundary = _refine_transition(
            predicate,
            times[index - 1],
            times[index],
            previous.blocked,
            scenario.refinement_tolerance,
        )
        if current.blocked:
            start = boundary
            contributors = set(current.blocking_smoke_ids)
        elif start is not None:
            duration = max(0.0, boundary - start)
            intervals.append(
                OcclusionInterval(
                    start=round(start, 6),
                    end=round(boundary, 6),
                    duration=round(duration, 6),
                    blocking_smoke_ids=ordered_smoke_ids(contributors),
                )
            )
            start = None
            contributors.clear()

    if start is not None:
        duration = max(0.0, scenario.duration - start)
        intervals.append(
            OcclusionInterval(
                start=round(start, 6),
                end=round(scenario.duration, 6),
                duration=round(duration, 6),
                blocking_smoke_ids=ordered_smoke_ids(contributors),
            )
        )
    return intervals


def simulate(scenario: SimulationScenario) -> SimulationResponse:
    drones = {drone.id: drone for drone in scenario.drones}
    event_list = [
        smoke_bomb_event(bomb, drones[bomb.drone_id], scenario.gravity)
        for bomb in scenario.smoke_bombs
    ]
    events = {event.smoke_bomb_id: event for event in event_list}
    target_samples = sample_target(scenario.target)

    event_times: list[float] = []
    for event in event_list:
        event_times.extend(
            [event.release_time, event.detonation_time, event.active_until]
        )
    event_times.extend(missile_impact_time(missile) for missile in scenario.missiles)

    frame_times = _time_grid(scenario.duration, scenario.time_step, event_times)
    frames: list[SimulationFrame] = []
    for time in frame_times:
        missile_states: list[MissileState] = []
        for missile in scenario.missiles:
            position, active = missile_position(missile, time)
            missile_states.append(
                MissileState(id=missile.id, position=_vec3(position), active=active)
            )
        drone_states = [
            TimedObjectState(id=drone.id, position=_vec3(drone_position(drone, time)))
            for drone in scenario.drones
        ]
        bomb_states = [
            smoke_bomb_state(
                bomb,
                drones[bomb.drone_id],
                events[bomb.id],
                scenario.gravity,
                time,
            )
            for bomb in scenario.smoke_bombs
        ]
        occlusions = [
            evaluate_occlusion(scenario, missile, time, target_samples, events)
            for missile in scenario.missiles
        ]
        frames.append(
            SimulationFrame(
                time=round(time, 10),
                missiles=missile_states,
                drones=drone_states,
                smoke_bombs=bomb_states,
                occlusions=occlusions,
            )
        )

    occlusion_by_missile: dict[str, MissileOcclusionResult] = {}
    for missile in scenario.missiles:
        intervals = _occlusion_intervals(
            scenario, missile, target_samples, events, event_times
        )
        occlusion_by_missile[missile.id] = MissileOcclusionResult(
            missile_id=missile.id,
            impact_time=round(missile_impact_time(missile), 6),
            intervals=intervals,
            total_duration=round(sum(interval.duration for interval in intervals), 6),
        )

    return SimulationResponse(
        duration=scenario.duration,
        time_step=scenario.time_step,
        occlusion_mode=scenario.occlusion_mode,
        target_samples=[_vec3(point) for point in target_samples],
        smoke_bomb_events=event_list,
        occlusion_by_missile=occlusion_by_missile,
        frames=frames,
    )
