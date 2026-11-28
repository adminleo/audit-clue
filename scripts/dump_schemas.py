"""Write contracts/*.schema.json from backend/contracts.py."""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from backend.contracts import SCHEMAS  # noqa: E402

out = pathlib.Path(__file__).resolve().parents[1] / "contracts"
out.mkdir(exist_ok=True)
for name, model in SCHEMAS.items():
    schema = model.model_json_schema()
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    (out / f"{name}.schema.json").write_text(json.dumps(schema, indent=2) + "\n")
    print("wrote", name)
