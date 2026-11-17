# État réel du projet Clair

Dernière mise à jour : 2026-11-17 (session agent autonome, branche `agent/autonomous-hardening`).
Ce document décrit ce qui a été **vérifié**, pas ce que la documentation affirme.

## Source de vérité et dépôt local

- Dépôt : `github.com/eulogep/clair-journal-sante` (privé), branche de référence `main` (`90a2844`).
- La copie locale `~/Desktop/Developer/journal_sante_partage` n'avait **aucun remote** et
  était en retard de 15 commits (arrêtée à `bb148aa`). Le remote `origin` a été ajouté et
  la branche de travail `agent/autonomous-hardening` part de `origin/main`.
- La branche locale `docs/update-readme` contient un commit non publié (`ea2845e`, une
  ligne du README). Elle a été conservée telle quelle.
- `apps/api/.env.example` apparaît modifié localement : ce sont uniquement des fins de
  ligne CRLF issues de Windows. Non commité.
- `mac reprend.txt` (note personnelle de passation) : non suivi, non commité.
- `apps/api/.env` existe localement : jamais lu ni affiché.

## Architecture vérifiée

| Couche | Réalité constatée |
|---|---|
| PWA | JavaScript natif sans build (`app.js` ~1000 lignes très compactes, `api-client.js`, modules photos/graphiques/résumés), `localStorage` comme stockage principal, service worker « réseau d'abord » |
| Mobile | Capacitor 8.5 (Android), APK de test 1.11.1 construit par GitHub Actions |
| API | FastAPI 0.139, SQLAlchemy 2, Alembic (11 révisions), psycopg 3 ; Python 3.13 en CI/Docker |
| Base | Neon PostgreSQL 18 en production ; SQLite en développement et en test |
| IA | DeepSeek côté serveur (extraction de saisie, résumés), repli déterministe sans clé |
| Hébergement | Azure Container Apps (web Caddy + API), 0 à 1 réplica (démarrages à froid) |
| Migrations | Appliquées **manuellement** (pas au démarrage du conteneur) |

## Sécurité : constats

Points solides, vérifiés dans le code et les tests :

- Isolation par `user_id` systématique dans les requêtes.
- Coach : relation acceptée, permission par catégorie, brouillons exclus.
- Liens de partage et invitations : jetons stockés hachés (SHA-256), filtrage des valeurs exposées.
- PBKDF2-SHA256 à 600 000 itérations, protection contre l'énumération par temps de réponse au login.
- En-têtes de sécurité, CSP stricte côté Caddy, limitation de débit en mémoire.
- Docs OpenAPI désactivées en production, validation de configuration au démarrage.
- Les résumés IA n'envoient que des agrégats autorisés.

Faiblesses corrigées dans cette session : voir `CHANGELOG_AGENT.md`.

## Fonctionnalités (d'après le code et les tests)

Journal en langage naturel, corrections et suppressions par commande, cycle de vie du
rapport (brouillon, complété, relu, rouvert), Open Food Facts (code-barres, recherche,
favoris, recettes), liens de partage révocables, rôles coach/élève, invitations, permissions
granulaires, tableau de bord coach, objectifs/tâches/commentaires, notifications, photos
OneDrive (désactivées en production), graphiques de progression, résumés IA, import/export
JSON, changement de mot de passe et suppression de compte confirmée (ajoutés ici).

## Environnement local de ce Mac

- Les Python 3.11, 3.13 et 3.15 de Homebrew sont **cassés** (`pyexpat` lié à une `libexpat`
  système incompatible). Python 3.12 fonctionne. Pour réparer : `brew reinstall expat python@3.13`
  (non fait, c'est l'environnement de l'utilisateur).
- Le `.venv/` à la racine vient de Windows (`Scripts/`) : inutilisable sur macOS.
- Docker est installé, mais son démon n'était pas lancé.
- Les navigateurs Playwright sont en cache (`~/Library/Caches/ms-playwright`).
