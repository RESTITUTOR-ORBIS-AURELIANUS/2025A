"""Pydantic request and response models for the simulation API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ApiModel(BaseModel):
    """Base model shared by all API payloads."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Vec3(ApiModel):
    x: float
    y: float
    z: float


class TargetCylinder(ApiModel):
    id: str = Field(default="real-target", min_length=1, max_length=80)
    base_center: Vec3 = Field(default_factory=lambda: Vec3(x=0.0, y=200.0, z=0.0))
    radius: float = Field(default=7.0, gt=0.0, le=1_000.0)
    height: float = Field(default=10.0, gt=0.0, le=1_000.0)
    radial_samples: int = Field(default=24, ge=8, le=48)
    vertical_samples: int = Field(default=3, ge=2, le=6)


class Missile(ApiModel):
    id: str = Field(min_length=1, max_length=80)
    initial_position: Vec3
    speed: float = Field(default=300.0, gt=0.0, le=2_000.0)
    target_point: Vec3 = Field(default_factory=lambda: Vec3(x=0.0, y=0.0, z=0.0))


class Drone(ApiModel):
    id: str = Field(min_length=1, max_length=80)
    initial_position: Vec3
    speed: float = Field(ge=70.0, le=140.0)
    heading_deg: float = Field(
        description="Horizontal heading in degrees, counter-clockwise from +x."
    )


class SmokeBomb(ApiModel):
    id: str = Field(min_length=1, max_length=80)
    drone_id: str = Field(min_length=1, max_length=80)
    release_time: float = Field(ge=0.0, le=120.0)
    fuse_delay: float = Field(ge=0.0, le=120.0)
    cloud_radius: float = Field(default=10.0, gt=0.0, le=1_000.0)
    cloud_duration: float = Field(default=20.0, gt=0.0, le=120.0)
    sink_speed: float = Field(default=3.0, ge=0.0, le=100.0)


OcclusionMode = Literal["full", "partial"]


class SimulationScenario(ApiModel):
    duration: float = Field(default=30.0, gt=0.0, le=120.0)
    time_step: float = Field(default=0.1, ge=0.02, le=1.0)
    refinement_tolerance: float = Field(default=0.0001, ge=0.000001, le=0.01)
    occlusion_mode: OcclusionMode = "full"
    gravity: float = Field(default=9.8, gt=0.0, le=30.0)
    target: TargetCylinder = Field(default_factory=TargetCylinder)
    missiles: list[Missile] = Field(min_length=1, max_length=3)
    drones: list[Drone] = Field(min_length=1, max_length=5)
    smoke_bombs: list[SmokeBomb] = Field(default_factory=list, max_length=15)

    @model_validator(mode="after")
    def validate_references_and_trajectories(self) -> "SimulationScenario":
        missile_ids = [missile.id for missile in self.missiles]
        drone_ids = [drone.id for drone in self.drones]
        bomb_ids = [bomb.id for bomb in self.smoke_bombs]

        for label, ids in (
            ("missile", missile_ids),
            ("drone", drone_ids),
            ("smoke bomb", bomb_ids),
        ):
            if len(ids) != len(set(ids)):
                raise ValueError(f"{label} ids must be unique")

        drone_by_id = {drone.id: drone for drone in self.drones}
        releases_by_drone: dict[str, list[float]] = {}
        for bomb in self.smoke_bombs:
            drone = drone_by_id.get(bomb.drone_id)
            if drone is None:
                raise ValueError(
                    f"smoke bomb {bomb.id!r} references unknown drone {bomb.drone_id!r}"
                )
            detonation_height = (
                drone.initial_position.z
                - 0.5 * self.gravity * bomb.fuse_delay * bomb.fuse_delay
            )
            if detonation_height < 0.0:
                raise ValueError(
                    f"smoke bomb {bomb.id!r} would detonate below ground; "
                    "reduce fuse_delay or increase the drone altitude"
                )
            releases_by_drone.setdefault(bomb.drone_id, []).append(bomb.release_time)

        for drone_id, release_times in releases_by_drone.items():
            ordered = sorted(release_times)
            if len(ordered) > 3:
                raise ValueError(
                    f"drone {drone_id!r} may release at most 3 smoke bombs"
                )
            for previous, current in zip(ordered, ordered[1:]):
                if current - previous < 1.0 - 1e-9:
                    raise ValueError(
                        f"drone {drone_id!r} must leave at least 1 second "
                        "between smoke-bomb releases"
                    )

        for missile in self.missiles:
            dx = missile.initial_position.x - missile.target_point.x
            dy = missile.initial_position.y - missile.target_point.y
            dz = missile.initial_position.z - missile.target_point.z
            if dx * dx + dy * dy + dz * dz <= 1e-12:
                raise ValueError(
                    f"missile {missile.id!r} must start away from its target point"
                )

        if self.target.base_center.z < 0.0:
            raise ValueError("target base must not be below ground")
        for missile in self.missiles:
            if missile.initial_position.z < 0.0:
                raise ValueError(
                    f"missile {missile.id!r} must not start below ground"
                )
        for drone in self.drones:
            if drone.initial_position.z < 0.0:
                raise ValueError(f"drone {drone.id!r} must not start below ground")

        # Bound deliberately exposes enough headroom for the complete problem
        # (3 missiles, 5 drones and 15 bombs) at the default sample density,
        # while rejecting combinations likely to monopolize the local API.
        scan_points = int(self.duration / min(self.time_step, 0.02)) + 2
        target_points = (
            (self.target.radial_samples + 1) * self.target.vertical_samples
            + 2
            * self.target.radial_samples
            * (self.target.vertical_samples - 1)
        )
        estimated_checks = (
            scan_points
            * len(self.missiles)
            * target_points
            * max(1, len(self.smoke_bombs))
        )
        if estimated_checks > 30_000_000:
            raise ValueError(
                "scenario is too expensive; reduce duration, target samples, "
                "missiles, or smoke bombs"
            )

        return self


class TimedObjectState(ApiModel):
    id: str
    position: Vec3


class MissileState(TimedObjectState):
    active: bool


class SmokeBombState(TimedObjectState):
    phase: Literal["attached", "falling", "cloud", "expired"]
    cloud_radius: float | None = None


class OcclusionState(ApiModel):
    missile_id: str
    blocked: bool
    status: Literal["none", "partial", "full"]
    occluded_sample_count: int
    total_sample_count: int
    occlusion_ratio: float = Field(
        description="Fraction of sampled target sight lines intersected by smoke."
    )
    blocking_smoke_ids: list[str]


class SimulationFrame(ApiModel):
    time: float
    missiles: list[MissileState]
    drones: list[TimedObjectState]
    smoke_bombs: list[SmokeBombState]
    occlusions: list[OcclusionState]


class SmokeBombEvent(ApiModel):
    smoke_bomb_id: str
    drone_id: str
    release_time: float
    detonation_time: float
    active_until: float
    drop_point: Vec3
    detonation_point: Vec3


class OcclusionInterval(ApiModel):
    start: float
    end: float
    duration: float
    blocking_smoke_ids: list[str]


class MissileOcclusionResult(ApiModel):
    missile_id: str
    impact_time: float
    intervals: list[OcclusionInterval]
    total_duration: float


class SimulationResponse(ApiModel):
    duration: float
    time_step: float
    occlusion_mode: OcclusionMode
    target_samples: list[Vec3]
    smoke_bomb_events: list[SmokeBombEvent]
    occlusion_by_missile: dict[str, MissileOcclusionResult]
    frames: list[SimulationFrame]
