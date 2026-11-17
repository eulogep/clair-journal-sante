# Validation

Toutes les commandes ci-dessous ont été **exécutées** le 2026-11-17 sur la branche
`agent/autonomous-hardening`, uniquement avec des données synthétiques.

## Environnement de test

- API : Python **3.12** dans un venv temporaire (Python 3.13 de Homebrew inutilisable sur
  ce Mac, voir `PROJECT_STATE.md`). La CI reste en 3.13 ; aucune syntaxe propre à 3.13
  n'a été introduite.
- Web : Node 26.8.1.

## Résultats

| Contrôle | Résultat |
|---|---|
| `ruff check app tests migrations` | OK |
| `pytest` | **53 passed** (47 au départ ; +6 : mot de passe ×3, suppression de compte, révision du schéma, garde `/ready`) |
| `alembic upgrade head` → `check` → `downgrade base` → `upgrade head` (SQLite fichier) | OK, aucun écart modèle/migration |
| Migration `0011` sur une base SQLite contenant un utilisateur synthétique | Montée et descente sans perte de ligne |
| `node --check` sur les 8 fichiers JS | OK |
| 8 tests web `tests/*.mjs` | OK, dont le nouveau `sync-concurrency-smoke.mjs` (8 scénarios) |

## Test de bout en bout (Chromium headless, 390×844)

API locale (SQLite synthétique, clés IA vidées, OneDrive désactivé) et PWA servies en HTTP
local. Script : `scratchpad/e2e/run.mjs` (hors dépôt).

| Scénario | `origin/main` | Branche |
|---|---|---|
| Saisie pendant une synchro ralentie à 2,5 s | **2ᵉ entrée perdue** (ni locale, ni serveur) | 2 entrées conservées et synchronisées |
| Changement de mot de passe | — | ancien jeton → 401, nouveau → 200 |
| Jeton invalide pendant une synchro | — | message « Session expirée », bouton « Se connecter », 2 entrées locales intactes |
| Suppression de compte, mauvais mot de passe | — | refusée, compte toujours accessible |
| Suppression de compte, bon mot de passe | — | compte supprimé, entrées locales conservées |
| Erreurs JavaScript | aucune | aucune |

## CI GitHub (PR #10)

Au premier passage, `pip-audit` échouait sur `pillow 12.3.0` (nouveaux avis, déjà présents
sur `main`) ; corrigé par `pillow==13.0.0`. Les jobs `api` (lint, 53 tests en Python 3.13,
`alembic check` et aller-retour des migrations, `pip-audit`, détection de secrets, image
Docker), `web` et `Build debug APK` passent ensuite. GitGuardian signale un faux positif
(mot de passe fictif dans un test du commit `cb42ee1`, retiré dans un commit suivant) :
l'incident est à classer « faux positif » dans le tableau de bord GitGuardian.

## Non vérifié

- Migrations sur **PostgreSQL** : Docker était arrêté et aucun Postgres n'est disponible
  localement. Les migrations sont additives et la CI les exécute sur SQLite seulement.
- Appareils réels Android et iPhone.
- Comportement de la sonde de disponibilité d'Azure Container Apps face au `503` de `/ready`.
