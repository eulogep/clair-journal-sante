# API Clair

Backend FastAPI du journal santé privé.

Version 1.11.0 — Developed by Euloge Junior MABIALA.

## Développement rapide avec SQLite

Depuis la racine :

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --app-dir apps/api
```

La documentation interactive est disponible sur `http://localhost:8000/docs`.

## Agent d’extraction DeepSeek/OpenAI

L’endpoint authentifié `POST /v1/agent/extract` transforme une phrase en propositions d’entrées strictement validées. Il n’écrit rien en base. Pour utiliser le crédit DeepSeek V4 Pro, copier les variables de `.env.example` dans `.env` et définir la clé côté serveur :

```dotenv
DEEPSEEK_API_KEY=...
DEEPSEEK_API_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-pro
```

`DEEPSEEK_API_URL` peut être remplacée par l’URL d’un autre fournisseur compatible qui distribue ce modèle. DeepSeek est prioritaire sur OpenAI lorsque les deux clés existent. La clé ne doit jamais être exposée au navigateur. Si elle manque, si l’appel échoue, si le modèle refuse ou si son résultat est invalide, le parseur déterministe prend automatiquement le relais. Les réponses indiquent `provider`, `model` et `fallback_reason` pour rendre le comportement observable sans révéler de secret.

## Liens de partage

`POST /v1/shares` crée un lien temporaire avec une liste fermée de permissions. Le jeton est retourné une seule fois, puis seul son condensat SHA-256 est conservé. Le lien frontend utilise `#share=` pour empêcher l’envoi du jeton dans l’URL HTTP. `POST /v1/public/shares/resolve` renvoie une vue nettoyée, sans texte source, e-mail, IP ou identité du propriétaire.

Définir l’origine publique avant déploiement :

```dotenv
PUBLIC_WEB_URL=https://journal.example
```

## Invitations coach–élève

Un compte `coach` peut créer une invitation temporaire. Le jeton brut est
retourné une seule fois dans un lien `#invite=` ; seul son SHA-256 est conservé.
L’élève doit être connecté avec l’adresse invitée et choisit toutes les
permissions lors de l’acceptation.

Les invitations peuvent être copiées depuis l’interface. Aucun e-mail n’est
envoyé automatiquement tant qu’un fournisseur de messagerie n’est pas configuré.

## Rapports et notifications

Un élève complète son rapport avec `POST /v1/reports/{date}/complete` et peut le
rouvrir explicitement avec `POST /v1/reports/{date}/reopen`. La complétion est
idempotente. Un coach ne peut marquer le rapport comme relu que si la relation
est acceptée et qu’au moins une permission de lecture reste active.

Les notifications sont créées côté serveur, ne contiennent aucune donnée de
santé et sont accessibles uniquement à leur destinataire via
`GET /v1/notifications`.

## Dashboard coach

`GET /v1/coach/dashboard` agrège les relations acceptées, invitations,
notifications et rapports finalisés. Le rôle coach est obligatoire, mais ne
suffit pas : chaque métrique est calculée uniquement pour les élèves liés et
selon leurs permissions actuelles.

Un rapport `draft` ou `reopened` n’est jamais exposé au coach. Depuis la
version 1.8, les objectifs et tâches utilisent `/v1/goals`, tandis que les
commentaires sont liés à l’identifiant du rapport. Ils exigent respectivement
`can_assign_goals` ou `can_comment` et une relation acceptée. Les photos ne
sont lisibles par un coach qu’avec `can_view_progress_photos`. Voir
`docs/goals-comments.md` et `docs/onedrive-progress-photos.md`.

## OneDrive et photos privées

`GET /v1/cloud/onedrive/connect` démarre un OAuth serveur avec `state` anti-CSRF
et PKCE. Le callback chiffre les jetons avec AES-256-GCM. L’API limite Microsoft
Graph à `Files.ReadWrite.AppFolder`, traite les images côté serveur et ne
retourne jamais de jeton ou d’URL publique. La configuration Entra complète est
documentée dans `docs/onedrive-progress-photos.md`.

## Graphiques de progression

`GET /v1/progress-charts` calcule à la demande les séries de 7, 30 ou 90 jours
depuis les entrées, rapports, objectifs et tâches existants. Aucune table
d’agrégats n’est créée. Pour un coach, `student_id` est obligatoire et chaque
série est supprimée si la relation ou la permission correspondante manque.

## Résumés IA contrôlés

`POST /v1/ai-summaries` accepte `daily`, `weekly` ou `monthly`. Le calcul est
éphémère : aucun résumé ni prompt n’est persisté. L’élève reçoit ses propres
agrégats ; un coach doit fournir `student_id`, disposer d’une relation acceptée,
et ne reçoit que les métriques autorisées issues des rapports finalisés.

Le serveur construit toujours un résumé déterministe avant l’appel. DeepSeek
reçoit uniquement les observations agrégées, les dates, les métriques autorisées
et la liste des données manquantes. Les textes libres du journal ne sont jamais
inclus. Une clé absente, une panne, un schéma invalide, un nombre inventé ou une
formulation médicale déclenche le repli déterministe. La route partage la limite
de débit des appels IA.

## PostgreSQL avec Docker

```bash
docker compose up --build
```

Avant une utilisation hors développement, remplacer `TOKEN_SECRET`, utiliser un gestionnaire de secrets et exécuter les migrations :

```bash
alembic upgrade head
```

## Tests

```powershell
cd apps/api
..\..\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
..\..\.venv\Scripts\python.exe -m pytest
```

SQLite en mémoire est réservé aux tests. PostgreSQL est la cible des environnements partagés.

## Authentification

Cette version fournit des comptes locaux, des jetons HMAC courts et les rôles
`student`, `coach` et `admin`. Une inscription publique est toujours créée
comme élève et aucune route ne permet de changer son propre rôle.

L’attribution contrôlée d’un rôle est une opération serveur explicite :

```powershell
cd apps\api
..\..\.venv\Scripts\python.exe -m app.manage_roles coach@example.com coach --confirm
```

La cible de production est un fournisseur OIDC ; aucune intégration OIDC n’est
encore implémentée.
