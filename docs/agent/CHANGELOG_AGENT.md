# Modifications effectuées par l'agent

Branche `agent/autonomous-hardening` (depuis `origin/main` `90a2844`). Commits locaux,
**non poussés**. Chaque commit est atomique et réversible avec `git revert <sha>`.

## Session du 2026-11-17

| Commit | Priorité | Modification |
|---|---|---|
| `5db25b9` | P0/P1 | **Perte de données à la synchronisation.** `syncAll` réécrivait un instantané périmé du store après plusieurs appels réseau, y compris en cas d'erreur : toute saisie faite pendant une synchro était perdue. `add()` avait le même défaut autour de l'appel IA et résolvait la date cible après l'attente. Chaque résultat réseau est désormais appliqué sur l'état local le plus récent. |
| `0892f56` | P0 | Modèles alignés sur le schéma réellement migré (unicité par contrainte). CI : `alembic check`, puis aller-retour downgrade/upgrade. |
| `08ce634` | P1 | Session expirée : le client oublie le jeton sur un 401 et émet `clair:session-expired` ; l'interface invite à se reconnecter. |
| `ec1aeda` | P0 | Changement de mot de passe (`POST /v1/auth/password`) avec révocation de toutes les autres sessions. Migration additive `0011`. |
| `949f11c` | P1 | Correctif trouvé par le test E2E : le message « session expirée » était écrasé par l'erreur brute. |
| `cb42ee1` | P0 | Suppression de compte soumise au mot de passe. Compatibilité contrôlée avec l'APK 1.11.1 (connexion de moins de 5 minutes). |
| `533fadd` | P0 | `/ready` répond 503 en production si la base n'est pas à `SCHEMA_REVISION`. Ordre « migrer puis déployer » documenté. |
| `f467e48` | P1 | `remove()` ne plante plus si l'entrée affichée a déjà été retirée par la synchro. |
| (PR #10) | P0 | `pillow` 12.3.0 → 13.0.0 (avis de sécurité publiés, `pip-audit` en échec). |

Fichiers de documentation mis à jour : `CHANGELOG.md` (section « Non publié »),
`docs/api/openapi.yaml`, `docs/deployment-production.md`, `docs/agent/*`.
