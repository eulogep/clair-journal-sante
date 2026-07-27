"""Create an atomic, verified backup of a Clair SQLite database."""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_database(path: Path) -> None:
    with closing(
        sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    ) as connection:
        result = connection.execute("PRAGMA integrity_check").fetchone()
    if result is None or result[0] != "ok":
        raise RuntimeError(f"Échec du contrôle d’intégrité SQLite : {result}")


def backup(source: Path, destination: Path, keep: int) -> Path:
    source = source.resolve(strict=True)
    if not source.is_file():
        raise ValueError("La source doit être un fichier SQLite")
    destination.mkdir(parents=True, exist_ok=True)
    destination = destination.resolve()

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    output = destination / f"clair-{timestamp}.db"
    temporary = destination / f".{output.name}.tmp"

    try:
        with (
            closing(
                sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
            ) as origin,
            closing(sqlite3.connect(temporary)) as target,
        ):
            origin.backup(target)
        verify_database(temporary)
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)

    manifest = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "source": source.name,
        "backup": output.name,
        "bytes": output.stat().st_size,
        "sha256": sha256(output),
    }
    output.with_suffix(".json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    backups = sorted(destination.glob("clair-*.db"), reverse=True)
    for expired in backups[keep:]:
        expired.unlink()
        expired.with_suffix(".json").unlink(missing_ok=True)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("clair.db"))
    parser.add_argument("--destination", type=Path, default=Path("backups"))
    parser.add_argument("--keep", type=int, default=14)
    args = parser.parse_args()
    if args.keep < 1:
        parser.error("--keep doit être supérieur ou égal à 1")
    output = backup(args.source, args.destination, args.keep)
    print(f"Sauvegarde vérifiée : {output}")


if __name__ == "__main__":
    main()
