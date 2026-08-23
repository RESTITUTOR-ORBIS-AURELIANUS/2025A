from __future__ import annotations

from fastapi.testclient import TestClient

from backend.main import app


client = TestClient(app)


def test_health() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_default_scenario_round_trips_through_simulation() -> None:
    scenario_response = client.get("/api/default-scenario")
    assert scenario_response.status_code == 200
    scenario = scenario_response.json()
    assert [missile["id"] for missile in scenario["missiles"]] == ["M1", "M2", "M3"]
    assert [drone["id"] for drone in scenario["drones"]] == [
        "FY1",
        "FY2",
        "FY3",
        "FY4",
        "FY5",
    ]

    simulation_response = client.post(
        "/api/simulate", json=scenario
    )
    assert simulation_response.status_code == 200
    payload = simulation_response.json()
    assert payload["occlusion_mode"] == "full"
    assert 1.38 < payload["occlusion_by_missile"]["M1"]["total_duration"] < 1.40
    assert payload["smoke_bomb_events"][0]["drop_point"]["x"] == 17_620.0
    assert payload["frames"]
    first_occlusion = payload["frames"][0]["occlusions"][0]
    assert "blocked" in first_occlusion
    assert "blocking_smoke_ids" in first_occlusion


def test_unknown_drone_reference_is_rejected() -> None:
    payload = client.get("/api/default-scenario").json()
    payload["smoke_bombs"][0]["drone_id"] = "missing"
    response = client.post("/api/simulate", json=payload)
    assert response.status_code == 422
