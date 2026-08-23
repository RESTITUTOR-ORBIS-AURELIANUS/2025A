from __future__ import annotations

import math

import pytest
from pydantic import ValidationError

from backend.defaults import default_scenario
from backend.models import (
    Drone,
    Missile,
    SimulationScenario,
    SmokeBomb,
    TargetCylinder,
    Vec3,
)
from backend.physics import (
    _distance_squared_to_segment,
    drone_position,
    missile_impact_time,
    simulate,
    smoke_bomb_event,
)


def test_question_one_event_points_follow_kinematics() -> None:
    scenario = default_scenario()
    drone = scenario.drones[0]
    bomb = scenario.smoke_bombs[0]
    event = smoke_bomb_event(bomb, drone, scenario.gravity)

    assert event.release_time == pytest.approx(1.5)
    assert event.detonation_time == pytest.approx(5.1)
    assert event.drop_point.x == pytest.approx(17_620.0)
    assert event.drop_point.y == pytest.approx(0.0, abs=1e-9)
    assert event.drop_point.z == pytest.approx(1_800.0)
    assert event.detonation_point.x == pytest.approx(17_188.0)
    assert event.detonation_point.y == pytest.approx(0.0, abs=1e-9)
    assert event.detonation_point.z == pytest.approx(1_736.496)


def test_drone_is_horizontal_and_constant_velocity() -> None:
    drone = default_scenario().drones[0]
    position = drone_position(drone, 2.0)
    assert position == pytest.approx((17_560.0, 0.0, 1_800.0), abs=1e-9)


def test_default_full_occlusion_matches_reference_scale() -> None:
    result = simulate(default_scenario())
    m1 = result.occlusion_by_missile["M1"]

    assert missile_impact_time(default_scenario().missiles[0]) == pytest.approx(
        66.99917, rel=1e-5
    )
    assert len(m1.intervals) == 1
    assert 1.38 < m1.total_duration < 1.40
    assert m1.intervals[0].start == pytest.approx(8.057, abs=0.002)
    assert m1.intervals[0].end == pytest.approx(9.449, abs=0.002)
    assert m1.intervals[0].blocking_smoke_ids == ["FY1-S1"]


def test_partial_mode_cannot_be_shorter_than_full_mode() -> None:
    full_scenario = default_scenario()
    partial_scenario = full_scenario.model_copy(update={"occlusion_mode": "partial"})
    full = simulate(full_scenario).occlusion_by_missile["M1"].total_duration
    partial = simulate(partial_scenario).occlusion_by_missile["M1"].total_duration
    assert partial >= full


def test_small_centered_cloud_is_partial_not_full() -> None:
    base = SimulationScenario(
        duration=1.0,
        time_step=0.1,
        occlusion_mode="full",
        target=TargetCylinder(
            base_center=Vec3(x=0.0, y=0.0, z=0.0),
            radius=7.0,
            height=10.0,
            radial_samples=16,
            vertical_samples=3,
        ),
        missiles=[
            Missile(
                id="M",
                initial_position=Vec3(x=100.0, y=0.0, z=5.0),
                speed=300.0,
                target_point=Vec3(x=0.0, y=0.0, z=0.0),
            )
        ],
        drones=[
            Drone(
                id="U",
                initial_position=Vec3(x=50.0, y=0.0, z=5.0),
                speed=70.0,
                heading_deg=90.0,
            )
        ],
        smoke_bombs=[
            SmokeBomb(
                id="S",
                drone_id="U",
                release_time=0.0,
                fuse_delay=0.0,
                cloud_radius=1.0,
            )
        ],
    )
    state = simulate(base).frames[0].occlusions[0]
    assert state.status == "partial"
    assert state.blocked is False

    partial = SimulationScenario.model_validate(
        {**base.model_dump(), "occlusion_mode": "partial"}
    )
    assert simulate(partial).frames[0].occlusions[0].blocked is True


def test_segment_distance_does_not_count_smoke_behind_target() -> None:
    missile = (10.0, 0.0, 0.0)
    target = (0.0, 0.0, 0.0)
    smoke_behind_target = (-5.0, 0.0, 0.0)
    assert _distance_squared_to_segment(smoke_behind_target, missile, target) == pytest.approx(
        25.0
    )


def test_non_finite_heading_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Drone(
            id="invalid",
            initial_position=Vec3(x=0.0, y=0.0, z=100.0),
            speed=100.0,
            heading_deg=math.inf,
        )


def test_more_than_three_bombs_on_one_drone_is_rejected() -> None:
    scenario = default_scenario()
    bombs = [
        SmokeBomb(
            id=f"S{index}",
            drone_id="FY1",
            release_time=float(index),
            fuse_delay=1.0,
        )
        for index in range(4)
    ]
    with pytest.raises(ValidationError):
        SimulationScenario.model_validate(
            scenario.model_copy(update={"smoke_bombs": bombs}).model_dump()
        )
