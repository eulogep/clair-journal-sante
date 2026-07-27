import argparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import SessionLocal
from .models import CoachProfile, StudentProfile, User


VALID_ROLES = ("student", "coach", "admin")


def assign_role(db: Session, email: str, role: str) -> User:
    normalized_email = email.strip().lower()
    if role not in VALID_ROLES:
        raise ValueError("Rôle invalide")
    user = db.scalar(select(User).where(User.email == normalized_email))
    if user is None:
        raise LookupError("Compte introuvable")
    user.role = role
    if role == "student" and user.student_profile is None:
        db.add(StudentProfile(user_id=user.id))
    if role == "coach" and user.coach_profile is None:
        db.add(CoachProfile(user_id=user.id))
    db.commit()
    db.refresh(user)
    return user


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Attribuer un rôle Clair depuis l’environnement serveur."
    )
    parser.add_argument("email")
    parser.add_argument("role", choices=VALID_ROLES)
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Confirmer explicitement la modification du compte.",
    )
    args = parser.parse_args()
    if not args.confirm:
        parser.error("Ajoutez --confirm pour appliquer cette modification sensible.")
    with SessionLocal() as db:
        try:
            user = assign_role(db, args.email, args.role)
        except (LookupError, ValueError) as error:
            parser.error(str(error))
    print(f"Rôle {user.role} attribué à {user.email}.")


if __name__ == "__main__":
    main()
