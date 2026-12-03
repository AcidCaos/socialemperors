"""Initialize JSON save storage without overwriting existing games."""
import os
from pathlib import Path


def main():
    saves = Path(os.environ.get("SAVES_DIR", "saves"))
    saves.mkdir(parents=True, exist_ok=True)
    print(f"JSON save storage ready: {saves.resolve()}")


if __name__ == "__main__":
    main()
