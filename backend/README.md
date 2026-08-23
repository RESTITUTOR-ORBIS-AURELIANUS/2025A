# Smoke simulation backend

Python 3.10+ and the packages in `requirements.txt` are required.

```bash
python -m pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

The editable default payload is available from `GET /api/default-scenario`.
Submit the same shape to `POST /api/simulate`. Interactive API documentation is
available at `http://127.0.0.1:8000/docs`.

Run the backend tests from the repository root with:

```bash
pytest backend/tests
```

`full` occlusion means every sampled line from a missile to the cylindrical
target's side and caps is intersected by at least one active smoke sphere.
`partial` means at least one sampled line is intersected. The reported
`occlusion_ratio` is the fraction of sampled sight lines, not an exact projected
area integral. The response includes both this raw status/ratio and the selected
mode's boolean `blocked` value.
