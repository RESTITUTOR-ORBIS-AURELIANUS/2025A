"""Default editable scenario based on Problem A."""

from __future__ import annotations

import math

from .models import (
    Drone,
    Missile,
    SimulationScenario,
    SmokeBomb,
    TargetCylinder,
    Vec3,
)


def default_scenario() -> SimulationScenario:
    """Return a new scenario object on every call.

    All three missiles and five drones start at the positions stated in the
    problem.  FY1 and its smoke bomb reproduce the prescribed setup in question
    1.  Because the other drones have no prescribed route in the statement,
    their editable defaults use 120 m/s and point horizontally at the decoy.
    """

    return SimulationScenario(
        duration=67.0,
        time_step=0.1,
        refinement_tolerance=0.0001,
        occlusion_mode="full",
        gravity=9.8,
        target=TargetCylinder(
            id="real-target",
            base_center=Vec3(x=0.0, y=200.0, z=0.0),
            radius=7.0,
            height=10.0,
            radial_samples=24,
            vertical_samples=3,
        ),
        missiles=[
            Missile(
                id="M1",
                initial_position=Vec3(x=20_000.0, y=0.0, z=2_000.0),
                speed=300.0,
                target_point=Vec3(x=0.0, y=0.0, z=0.0),
            ),
            Missile(
                id="M2",
                initial_position=Vec3(x=19_000.0, y=600.0, z=2_100.0),
                speed=300.0,
                target_point=Vec3(x=0.0, y=0.0, z=0.0),
            ),
            Missile(
                id="M3",
                initial_position=Vec3(x=18_000.0, y=-600.0, z=1_900.0),
                speed=300.0,
                target_point=Vec3(x=0.0, y=0.0, z=0.0),
            ),
        ],
        drones=[
            Drone(
                id="FY1",
                initial_position=Vec3(x=17_800.0, y=0.0, z=1_800.0),
                speed=120.0,
                heading_deg=180.0,
            ),
            Drone(
                id="FY2",
                initial_position=Vec3(x=12_000.0, y=1_400.0, z=1_400.0),
                speed=120.0,
                heading_deg=math.degrees(math.atan2(-1_400.0, -12_000.0)) % 360.0,
            ),
            Drone(
                id="FY3",
                initial_position=Vec3(x=6_000.0, y=-3_000.0, z=700.0),
                speed=120.0,
                heading_deg=math.degrees(math.atan2(3_000.0, -6_000.0)) % 360.0,
            ),
            Drone(
                id="FY4",
                initial_position=Vec3(x=11_000.0, y=2_000.0, z=1_800.0),
                speed=120.0,
                heading_deg=math.degrees(math.atan2(-2_000.0, -11_000.0)) % 360.0,
            ),
            Drone(
                id="FY5",
                initial_position=Vec3(x=13_000.0, y=-2_000.0, z=1_300.0),
                speed=120.0,
                heading_deg=math.degrees(math.atan2(2_000.0, -13_000.0)) % 360.0,
            ),
        ],
        smoke_bombs=[
            SmokeBomb(
                id="FY1-S1",
                drone_id="FY1",
                release_time=1.5,
                fuse_delay=3.6,
                cloud_radius=10.0,
                cloud_duration=20.0,
                sink_speed=3.0,
            )
        ],
    )
