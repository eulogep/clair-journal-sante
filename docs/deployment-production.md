# Déploiement de production

Cette procédure suppose un frontend et une API publiés derrière un reverse proxy TLS.
Servir les deux sur la même origine est recommandé : le frontend HTTPS utilise alors
automatiquement son origine pour joindre `/v1`.

## Préparation

1. Copier `apps/api/.env.production.example` vers `apps/api/.env`.
2. Générer `TOKEN_SECRET` avec un générateur cryptographique et ne jamais le committer.
3. Remplacer les domaines dans `PUBLIC_WEB_URL`, `ALLOWED_ORIGINS` et `ALLOWED_HOSTS`.
4. Placer `DEEPSEEK_API_KEY` uniquement dans le gestionnaire de secrets de l’hébergeur
   ou dans le fichier privé `apps/api/.env`.
5. Utiliser PostgreSQL pour un service persistant. Le stockage SQLite reste adapté à
   une instance unique avec sauvegardes locales.

En production, l’API refuse de démarrer si le secret par défaut est conservé, si
l’URL publique ou une origine CORS n’utilise pas HTTPS, ou si `ALLOWED_HOSTS`
contient un joker.

## Base de données

Avant chaque nouvelle version :

```powershell
.\.venv\Scripts\python.exe -m alembic -c apps\api\alembic.ini upgrade head
```

Pour PostgreSQL, activer aussi les sauvegardes quotidiennes de l’hébergeur et tester
leur restauration. La rétention minimale recommandée est de 14 sauvegardes.

Pour une instance SQLite :

```powershell
.\.venv\Scripts\python.exe tools\backup_sqlite.py --source clair.db --destination backups --keep 14
```

Chaque sauvegarde est produite par l’API de sauvegarde SQLite, contrôlée avec
`PRAGMA integrity_check` et accompagnée d’un manifeste SHA-256.

Pour restaurer, arrêter d’abord l’API :

```powershell
.\.venv\Scripts\python.exe tools\restore_sqlite.py backups\clair-AAAA.db --target clair.db --confirm
```

Le script conserve automatiquement une copie `before-restore` de la base remplacée.

## HTTPS et reverse proxy

Le reverse proxy doit :

- terminer TLS avec un certificat valide ;
- rediriger HTTP vers HTTPS ;
- transmettre `Host`, `X-Forwarded-For` et `X-Forwarded-Proto` ;
- limiter aussi les requêtes d’authentification et de partage à la périphérie ;
- ne pas journaliser le corps des requêtes ni l’en-tête `Authorization`.

Lancer Uvicorn en n’acceptant les en-têtes transférés que depuis l’adresse du proxy :

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir apps\api --host 127.0.0.1 --port 8000 --proxy-headers --forwarded-allow-ips 127.0.0.1
```

La même liste doit être placée dans `TRUSTED_PROXY_IPS`. Ne jamais utiliser `*`
pour un serveur directement accessible depuis Internet.

## Contrôles après déploiement

- `GET /health` répond `{"status":"ok"}`.
- `GET /ready` répond `{"status":"ready"}` après les migrations.
- `/docs`, `/redoc` et `/openapi.json` sont désactivés en production.
- Les réponses portent `nosniff`, `DENY`, `no-referrer` et `no-store`.
- Un accès répété à l’authentification finit par répondre `429` avec `Retry-After`.
- Un lien de partage révoqué répond toujours par l’erreur générique.
- Sur iPhone, la page est bien en HTTPS avant de retester la caméra.

La limitation intégrée est volontairement locale à un processus. Avec plusieurs
réplicas, conserver la protection du reverse proxy ou employer un limiteur partagé.
