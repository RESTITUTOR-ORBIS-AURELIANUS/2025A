"""HTTP entrypoint for the smoke-screen simulator."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .defaults import default_scenario
from .models import SimulationResponse, SimulationScenario
from .physics import simulate

app = FastAPI(
    title="Smoke Screen 3D Simulation API",
    description=(
        "Simulates missiles, constant-heading drones, ballistic smoke bombs, "
        "descending smoke clouds and sampled-cylinder line-of-sight occlusion."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/default-scenario", response_model=SimulationScenario)
def get_default_scenario() -> SimulationScenario:
    return default_scenario()


@app.post("/api/simulate", response_model=SimulationResponse)
def run_simulation(scenario: SimulationScenario) -> SimulationResponse:
    return simulate(scenario)
