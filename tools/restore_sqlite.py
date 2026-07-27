"""Verify and restore a Clair SQLite backup with a recovery copy."""

from __future__ import annotations

import argparse
import shutil
from datetime import datetime, timezone
from pathlib import Path

from backup_sqlite import verify_database


def restore(backup: Path, target: Path) -> Path | None:
    backup = backup.resolve(strict=True)
    verify_database(backup)
    target = target.resolve()
    target.parent.mkdir(parents=True, exist_ok=True)

    recovery: Path | None = None
    if target.exists():
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        recovery = target.with_name(f"{target.name}.before-restore-{timestamp}")
        shutil.copy2(target, recovery)

    temporary = target.with_name(f".{target.name}.restore.tmp")
    try:
        shutil.copy2(backup, temporary)
        verify_database(temporary)
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    return recovery


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path)
    parser.add_argument("--target", type=Path, default=Path("clair.db"))
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Confirme le remplacement de la base cible.",
    )
    args = parser.parse_args()
    if not args.confirm:
        parser.error("arrête l’API puis relance avec --confirm")
    recovery = restore(args.backup, args.target)
    print(f"Restauration vérifiée : {args.target}")
    if recovery:
        print(f"Copie de récupération : {recovery}")


if __name__ == "__main__":
    main()
