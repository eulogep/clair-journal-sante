<div align="center">
  <img src="./icon.svg" width="104" height="104" alt="Logo de Clair">

  <h1>Clair</h1>

  <p><strong>Le journal santé privé qui transforme le quotidien en données utiles,<br>sans transformer l’utilisateur en diagnostic.</strong></p>

  <p>
    Une PWA local-first, une API sécurisée et une plateforme coach–élève<br>
    conçues autour du consentement, de la lisibilité et du contrôle des données.
  </p>

  <p>
    <img alt="Version 2.0.0" src="https://img.shields.io/badge/version-2.0.0-1e493f?style=for-the-badge">
    <img alt="PWA local-first" src="https://img.shields.io/badge/PWA-local--first-e8f0e6?style=for-the-badge&labelColor=18322c&color=e8f0e6">
    <img alt="FastAPI" src="https://img.shields.io/badge/API-FastAPI-05998b?style=for-the-badge">
    <img alt="PostgreSQL 18" src="https://img.shields.io/badge/PostgreSQL-18-336791?style=for-the-badge">
    <img alt="Confidentialité par défaut" src="https://img.shields.io/badge/confidentialité-par_défaut-5e8068?style=for-the-badge">
  </p>

  <p>
    <a href="https://clair-web.proudmoss-95f09691.francecentral.azurecontainerapps.io"><strong>Ouvrir Clair en ligne</strong></a>
  </p>

  <p>
    <a href="#pourquoi-clair">Vision</a> ·
    <a href="#fonctionnalités">Fonctionnalités</a> ·
    <a href="#architecture-technique">Architecture</a> ·
    <a href="#design-et-expérience">Design</a> ·
    <a href="#démarrage-rapide">Installation</a> ·
    <a href="#sécurité-et-confidentialité">Sécurité</a> ·
    <a href="#documentation">Documentation</a>
  </p>
</div>

---

> [!IMPORTANT]
> Clair est un outil de journalisation, d’observation et de coaching. Il ne produit ni diagnostic, ni prescription, ni recommandation médicale. Le dépôt est un prototype avancé : il n’est pas présenté comme un dossier médical certifié ou comme une solution d’hébergement HDS.

## Pourquoi Clair

La plupart des outils de suivi imposent un formulaire avant même de laisser l’utilisateur raconter sa journée. Clair prend le chemin inverse : **la saisie naturelle d’abord, la structure ensuite**.

Une phrase comme :

> « J’ai dormi 7 h 30, bu 1,5 litre d’eau et couru 5 km ce matin. »

peut devenir plusieurs observations distinctes, éditables et traçables. Les calculs sont déterministes, les estimations sont signalées et aucune donnée locale n’est synchronisée sans action explicite.

| Principe | Traduction dans le produit |
|---|---|
| **Privé par défaut** | Journal local, consentement préalable, synchronisation volontaire |
| **Clair plutôt que magique** | Valeurs calculées, estimées et manquantes visuellement distinguées |
| **Contrôle utilisateur** | Correction, suppression, export, partage sélectif et révocation |
| **Coaching sans surveillance** | L’élève choisit chaque permission accordée au coach |
| **IA sous contrainte** | Schémas stricts, agrégats minimisés et repli déterministe |
| **Aucune conclusion médicale** | Descriptions prudentes et orientation vers un professionnel si nécessaire |

## État du projet

**Version applicative : 2.0.0**<br>
[Essayer la version 2.0 et voir les captures](docs/essayer-clair-v2.md)<br>
**Statut : bêta privée — API de production opérationnelle**<br>
**Langue principale : français**<br>
**Développé par : Euloge Junior MABIALA**

Le socle fonctionnel couvre aujourd’hui :

- la PWA hors ligne et le journal local ;
- les comptes et la synchronisation volontaire ;
- l’isolation multi-utilisateur dans PostgreSQL ;
- la relation coach–élève à permissions fines ;
- les rapports, objectifs, tâches et commentaires ;
- les produits alimentaires, favoris et recettes ;
- les graphiques de progression ;
- les résumés IA contrôlés ;
- les photos privées via OneDrive lorsque Microsoft Entra est configuré.

Quelques chiffres sur le dépôt actuel :

| Élément | État |
|---|---:|
| Routes HTTP FastAPI | 71 |
| Migrations Alembic | 11 |
| Tests API Python | 58 |
| Suites smoke JavaScript | 10 |
| Base de production | Neon PostgreSQL 18 — Francfort |
| Bibliothèque UI frontend | Aucune |
| Bibliothèque de graphiques | Aucune — SVG natif |
| Scripts analytiques tiers | Aucun |

## Fonctionnalités

### Journal personnel

- Saisie naturelle de plusieurs observations dans une seule phrase
- Alimentation, activité, sommeil, hydratation, poids, digestion, symptômes, bien-être et notes
- Dates naturelles : aujourd’hui, hier, avant-hier et jours précédents
- Activités structurées : durée, distance, séries, répétitions, charge et intensité
- Correction naturelle, édition directe, suppression ciblée et déplacement de date
- Clôture, réouverture et historique du cycle de vie d’une journée
- Totaux nutritionnels recalculés depuis les entrées, jamais stockés comme vérité indépendante
- Export et import JSON
- Audit minimal et prévention des doublons

### Nutrition et produits

- Recherche explicite dans Open Food Facts
- Lecture de codes EAN/UPC par caméra lorsque le navigateur le permet
- Repli local ZBar/WebAssembly lorsque `BarcodeDetector` est absent
- Saisie manuelle permanente du nom ou du code-barres
- Cache serveur des produits et des recherches
- Portions recalculées depuis les valeurs normalisées pour 100 g
- Produits favoris avec portion habituelle
- Recettes privées, ingrédients ordonnés et calcul par portion
- Données absentes conservées comme inconnues plutôt que remplacées par zéro

### Plateforme coach–élève

- Rôles serveur `student`, `coach` et `admin`
- Profils spécialisés sans changement libre de rôle
- Invitations temporaires liées à l’adresse exacte de l’élève
- Jetons affichés une seule fois et conservés uniquement sous forme hachée
- Acceptation, refus, expiration, révocation et protection contre le rejeu
- Douze permissions indépendantes contrôlées par l’élève
- Dashboard coach responsive limité aux élèves réellement liés
- Rapports quotidiens : brouillon, complété, relu ou rouvert
- Notifications internes sans copie de données de santé
- Objectifs partagés et tâches validables par l’élève
- Commentaires du coach sur les rapports autorisés
- Révocation effective dès la requête suivante

### Progression

- Séries de 7, 30 ou 90 jours
- Poids, énergie, nutrition, hydratation, sommeil, activité, rapports, objectifs et tâches
- Graphiques SVG générés à la demande
- Jours manquants affichés comme tels
- Données locales utilisées en repli lorsque l’élève est hors ligne
- Filtrage indépendant de chaque métrique côté coach
- Aucun agrégat persistant supplémentaire dans la base

### Photos privées

- Connexion OneDrive avec OAuth, PKCE S256 et `state` anti-CSRF
- Scope minimal `Files.ReadWrite.AppFolder`
- Jetons Microsoft chiffrés en AES-256-GCM côté serveur
- Import depuis la caméra ou la photothèque
- Orientation, redimensionnement, recompression et suppression des métadonnées
- Limite serveur à 4 Mo après traitement
- File d’attente hors ligne IndexedDB et reprise idempotente
- Galerie filtrable et comparaison côte à côte
- Aucune analyse morphologique, posturale ou médicale
- Accès coach soumis à `can_view_progress_photos`

### IA contrôlée

- Extraction distante optionnelle avec DeepSeek ou OpenAI
- Maximum de huit propositions structurées par requête
- Validation serveur avant enregistrement
- Repli automatique vers le parseur déterministe
- Résumés quotidiens, hebdomadaires ou mensuels déclenchés uniquement par clic
- DeepSeek limité aux agrégats autorisés
- Aucun nom, e-mail, texte source, symptôme, commentaire ou photo transmis pour les résumés
- Rejet des conclusions médicales, nombres inventés et sorties hors schéma
- Champ `provider` explicite : `deepseek` ou `deterministic`

## Une confidentialité réellement visible

Le modèle local-first n’est pas un slogan marketing. Il détermine le comportement de l’application :

```mermaid
flowchart LR
    U["Utilisateur"] -->|"saisie"| PWA["PWA Clair"]
    PWA --> PARSER["Parseur déterministe"]
    PARSER --> LOCAL[("Stockage local")]

    LOCAL -.->|"synchronisation volontaire"| API["API FastAPI"]
    API -->|"transactions isolées par propriétaire"| PG[("PostgreSQL")]

    API -.->|"requête explicite et minimale"| AI["DeepSeek / OpenAI"]
    API -.->|"produits uniquement"| OFF["Open Food Facts"]
    API -.->|"scope App Folder"| OD["OneDrive privé"]

    PWA -->|"export ou partage explicite"| SHARE["Destinataire choisi"]
```

- Sans compte ni synchronisation, le journal reste dans le navigateur.
- Le service worker met en cache les ressources statiques, **jamais les réponses API authentifiées**.
- Le token de session reste dans `sessionStorage`.
- Les liens sensibles utilisent un fragment `#share=` ou `#invite=` afin que leur jeton ne soit pas envoyé dans les journaux HTTP.
- Les photos ne disposent d’aucune URL OneDrive publique permanente.

## Architecture technique

### Vue d’ensemble

```mermaid
flowchart TB
    subgraph Client["Navigateur / PWA"]
        UI["HTML sémantique + CSS responsive"]
        APP["JavaScript natif"]
        SW["Service Worker"]
        LS[("localStorage")]
        IDB[("IndexedDB photos")]
        WASM["ZBar WebAssembly"]
    end

    subgraph Server["API FastAPI"]
        AUTH["Authentification et rôles"]
        DOMAIN["Journal, rapports, coaching"]
        POLICY["Permissions et isolation"]
        AGENT["Agent structuré et gardes IA"]
        MEDIA["Traitement Pillow"]
        CACHE["Cache Open Food Facts"]
    end

    subgraph Data["Données et services"]
        DB[("PostgreSQL 17/18")]
        GRAPH["Microsoft Graph / OneDrive"]
        FOOD["Open Food Facts"]
        LLM["DeepSeek ou OpenAI"]
    end

    UI --> APP
    APP --> SW
    APP --> LS
    APP --> IDB
    APP --> WASM
    APP -->|"HTTPS / JSON / Bearer"| AUTH
    AUTH --> POLICY
    POLICY --> DOMAIN
    DOMAIN --> DB
    AGENT --> LLM
    CACHE --> FOOD
    MEDIA --> GRAPH
```

### Stack

| Couche | Technologies | Rôle |
|---|---|---|
| Interface | HTML5, CSS3, JavaScript natif | Interface légère, sans framework ni build obligatoire |
| PWA | Manifest, Service Worker, Cache API | Installation et consultation hors ligne |
| Stockage navigateur | `localStorage`, IndexedDB | Journal local et file de photos |
| Scan | `BarcodeDetector`, ZBar WASM | Lecture EAN/UPC locale |
| API | FastAPI 0.139, Uvicorn, Pydantic | Contrats HTTP, validation et orchestration |
| Domaine | Python 3.12 / 3.13 | Règles métier et calculs déterministes |
| Persistance | SQLAlchemy 2, Alembic | Transactions, isolation et migrations |
| Base | PostgreSQL 17 en local, Neon PostgreSQL 18 en production | Persistance partagée |
| Images | Pillow | Validation, orientation et recompression |
| OAuth | Microsoft Graph, PKCE, AES-GCM | Photos dans le dossier OneDrive de l’utilisateur |
| Tests | Pytest, HTTPX, scripts Node, `oxlint`, `html-validate`, Bandit, Mypy | API, migrations, contrats DOM, PWA et sécurité |
| Conteneurs | Docker, Docker Compose | Développement reproductible |
| CI | GitHub Actions | Lint, tests, SAST, typage, audit `morluto/rea` et build d’image |

### Organisation du dépôt

```text
.
├── index.html                     Interface PWA
├── styles.css / share.css         Design system et vues partagées
├── app.js                         Journal local et orchestration UI
├── api-client.js                  Client HTTP et session
├── progress-*.js                  Photos et graphiques
├── ai-summaries.js                Résumés contrôlés
├── barcode-*.js                   Scan et repli navigateur
├── service-worker.js              Cache statique hors ligne
├── vendor/barcode/                ZBar WASM auto-hébergé
├── apps/api/
│   ├── app/                       API et domaine
│   ├── migrations/                Historique Alembic
│   ├── tests/                     Tests API et sécurité
│   ├── Dockerfile                 Image Python non-root
│   └── requirements*.txt          Dépendances verrouillées
├── docs/
│   ├── adr/                       Décisions d’architecture
│   ├── architecture/              Contexte, modèle et conteneurs
│   ├── privacy/                   Consentement et classification
│   └── security/                  Accès et menaces
├── tests/                         Suites smoke JavaScript
├── tools/                         Sauvegarde, restauration et test mobile
├── docker-compose.yml             Stack locale API + PostgreSQL
└── .github/workflows/ci.yml       Intégration continue
```

## Modèle coach–élève

Le rôle de coach ne donne jamais, à lui seul, accès à un journal.

```mermaid
sequenceDiagram
    participant C as Coach
    participant A as API Clair
    participant E as Élève
    participant D as PostgreSQL

    C->>A: Créer une invitation pour une adresse précise
    A->>D: Stocker uniquement le SHA-256 du jeton
    A-->>C: Afficher le lien une seule fois
    C-->>E: Transmettre le lien
    E->>A: Résoudre le jeton avec le compte invité
    E->>A: Choisir les permissions et accepter
    A->>D: Verrouiller puis créer la relation atomiquement
    C->>A: Demander une donnée élève
    A->>D: Vérifier rôle + relation + permission + propriétaire
    A-->>C: Retourner uniquement les catégories autorisées
```

Permissions disponibles :

| Lecture | Collaboration |
|---|---|
| Nutrition | Commenter un rapport |
| Activité | Attribuer des objectifs |
| Hydratation | Consulter les photos de progression |
| Sommeil | — |
| Poids | — |
| Bien-être | — |
| Digestion | — |
| Symptômes | — |
| Notes | — |

Toutes les permissions sont désactivées par défaut. Le coach ne possède aucune route permettant de les augmenter.

## Design et expérience

L’identité de Clair associe un halo ouvert, une page ivoire pour la saisie et un panneau bleu nuit pour le bilan. Instrument Serif donne leur caractère aux titres et aux chiffres clés. Figtree est utilisée pour la lecture et les actions. Les deux polices sont fournies avec l’application et disponibles hors ligne.

Le journal met la date et la saisie au premier plan. La chronologie suit immédiatement la saisie, tandis que le bilan passe dans la colonne de droite sur grand écran. Les tendances affichent les indicateurs de la période sélectionnée, puis les séries SVG et leurs jours sans mesure. Les vues de partage, de confidentialité et de coaching reprennent les mêmes styles de contrôles et de lecture.

Voir la [charte visuelle de Clair](docs/brand-spec.md) pour les couleurs, les ressources de marque et la distribution web et Android.

## Démarrage rapide

### Prérequis

- Docker Desktop avec WSL 2, ou Python 3.12 (recommandé en local sur macOS pour éviter le problème `pyexpat` de Python 3.13 Homebrew) / 3.13
- Node.js 24 (`>= 24.22.1`) pour les vérifications JavaScript et l’audit `morluto/rea`
- Un navigateur moderne
- PostgreSQL 17/18 via Docker pour le parcours complet

### 1. Cloner le dépôt

```bash
git clone <URL_DU_DEPOT>
cd journal_sante_partage
```

### 2. Lancer PostgreSQL et l’API

```bash
docker compose up --build -d
docker compose exec api alembic upgrade head
```

### 3. Servir la PWA

```bash
python -m http.server 8080
```

Ouvrir :

- PWA : `http://localhost:8080`
- API : `http://localhost:8000`
- Swagger : `http://localhost:8000/docs`
- Santé : `http://localhost:8000/health`
- Disponibilité DB : `http://localhost:8000/ready`

En HTTP local, le frontend utilise automatiquement `http://localhost:8000`. En HTTPS, il utilise sa propre origine et doit être placé derrière un reverse proxy qui relaie `/v1`, `/health` et `/ready`.

### Arrêter sans effacer les données

```bash
docker compose down
```

> [!CAUTION]
> `docker compose down -v` supprime volontairement le volume PostgreSQL local et toutes ses données.

## Exécution sans Docker

Depuis macOS / Linux (`bash` / `zsh`, recommandé en local avec Python 3.12) :

```bash
/opt/homebrew/bin/python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r apps/api/requirements-dev.txt
alembic -c apps/api/alembic.ini upgrade head
uvicorn app.main:app --app-dir apps/api --reload
```

Depuis PowerShell (Windows) :

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r apps\api\requirements-dev.txt
.\.venv\Scripts\python.exe -m alembic -c apps\api\alembic.ini upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir apps\api --reload
```

Pour ce mode, créer un fichier privé `apps/api/.env`. Ne jamais committer ce fichier.

## Configuration

### Variables principales

| Variable | Obligatoire | Description |
|---|---:|---|
| `APP_ENV` | Production | `development`, `test` ou `production` |
| `DATABASE_URL` | Production | URL SQLAlchemy PostgreSQL |
| `TOKEN_SECRET` | Production | Secret aléatoire d’au moins 32 caractères |
| `PUBLIC_WEB_URL` | Production | URL HTTPS publique du frontend |
| `ALLOWED_ORIGINS` | Production | Origines HTTPS séparées par des virgules |
| `ALLOWED_HOSTS` | Production | Hôtes explicites, jamais `*` |
| `TRUSTED_PROXY_IPS` | Derrière proxy | Adresses exactes des reverse proxies |
| `OPEN_FOOD_FACTS_USER_AGENT` | Déploiement | Contact réel pour l’usage de l’API publique |
| `DEEPSEEK_API_KEY` | Non | Extraction distante et résumés contrôlés |
| `OPENAI_API_KEY` | Non | Extraction distante alternative |

### OneDrive

| Variable | Description |
|---|---|
| `ONEDRIVE_ENABLED` | Active explicitement le fournisseur |
| `TOKEN_ENCRYPTION_KEY` | Clé AES-256 encodée en base64url |
| `MICROSOFT_CLIENT_ID` | Identifiant de l’application Entra |
| `MICROSOFT_CLIENT_SECRET` | Secret exclusivement serveur |
| `MICROSOFT_TENANT_ID` | `common` ou tenant autorisé |
| `MICROSOFT_REDIRECT_URI` | Callback HTTPS exact |
| `MICROSOFT_SCOPES` | `offline_access Files.ReadWrite.AppFolder` |

> [!WARNING]
> Une clé API ou OAuth ne doit jamais apparaître dans le frontend, `.env.example`, Git, une capture d’écran ou une issue. Toute clé ayant été exposée doit être remplacée.

## Comptes et rôles de développement

L’inscription crée toujours un compte élève. Cette décision empêche un utilisateur de s’attribuer le rôle coach.

Pour promouvoir explicitement un compte local :

```bash
docker compose exec api python -m app.manage_roles coach@example.com coach --confirm
```

Le parcours recommandé est ensuite :

1. le coach crée une invitation pour l’adresse exacte de l’élève ;
2. l’élève ouvre le lien avec le compte invité ;
3. l’élève sélectionne les permissions ;
4. l’API crée la relation dans une transaction ;
5. chaque accès futur revérifie la relation et les permissions.

## API

L’API de développement expose Swagger sur `/docs`. Une spécification versionnée est également disponible dans [`docs/api/openapi.yaml`](./docs/api/openapi.yaml).

| Domaine | Capacités principales |
|---|---|
| Authentification | Inscription, connexion et token Bearer |
| Profils | Compte courant, profil élève et profil coach |
| Journal | Journées, entrées, statuts et synchronisation |
| Partage | Liens temporaires, accès public filtré et révocation |
| Nutrition | Recherche, code-barres, portions, favoris et recettes |
| Coaching | Invitations, relations et permissions |
| Rapports | Complétion, relecture, réouverture et notifications |
| Objectifs | Objectifs, tâches, validations et commentaires |
| Dashboard | Élèves liés, rapports et métriques autorisées |
| Progression | Séries temporelles filtrées par permission |
| Photos | OAuth, upload, galerie, image privée et suppression |
| IA | Extraction structurée et résumés contrôlés |

En production, `/docs`, `/redoc` et `/openapi.json` sont volontairement désactivés.

## Tests et qualité

### Frontend

```bash
npm ci
npm run lint     # oxlint (.oxlintrc.json) + html-validate (.htmlvalidate.json)
npm test         # node --check sur *.js/tools/*.mjs/tests/*.mjs + 10 suites tests/*.mjs
npm run check    # exécute lint + test
```

Les 10 suites exécutées par `npm test` (`tools/run-js-tests.mjs`) couvrent `core-smoke.mjs`, `api-client-smoke.mjs`, `barcode-polyfill-loader-smoke.mjs`, `barcode-scanner-smoke.mjs`, `dom-contract-smoke.mjs`, `sync-smoke.mjs`, `sync-concurrency-smoke.mjs`, `service-worker-smoke.mjs`, `rea-audit-smoke.mjs` et `tools-smoke.mjs`.

### Audit sécurité (`morluto/rea`)

```bash
npm run audit:rea
```

`tools/rea_audit.mjs` détecte automatiquement un runtime Node.js compatible (`^24.22.1 || >=26.12.1`, par ex. `/opt/homebrew/opt/node@24/bin/node`) et exécute `rea-agents` :

- `audit-release-exposure` sur le bundle `www/` généré par `tools/build-mobile.mjs` (`--fail_on medium`) ;
- `analyze-javascript-application` sur `www/` (`--integrity-policy fail`) ;
- `inspect-sqlite-database` sur `clair.db` s’il est présent ;
- `inspect-apk-signature` sur l’APK de debug s’il a été compilé.

### Backend Python

```bash
cd apps/api
../../.venv/bin/ruff check app tests migrations ../../tools
../../.venv/bin/bandit -c pyproject.toml -r app ../../tools -q
../../.venv/bin/mypy app ../../tools
../../.venv/bin/python -m compileall -q app tests migrations ../../tools
../../.venv/bin/pytest
../../.venv/bin/pip-audit -r requirements.txt
../../.venv/bin/alembic upgrade head
```

### Docker

```bash
docker build -t clair-api:test apps/api
docker compose up --build -d
docker compose ps
```

La CI GitHub exécute le lint JS/HTML/Python, Bandit, Mypy, les tests, les migrations PostgreSQL 18, l’audit des dépendances, l’audit `morluto/rea` et la construction des images Docker. Elle ne doit recevoir ni donnée réelle ni secret de production.

## Sécurité et confidentialité

### Défenses actuellement implémentées

| Surface | Mesure |
|---|---|
| Mots de passe | Dérivation PBKDF2 |
| Sessions | Jetons signés, durée limitée, stockage navigateur en session |
| Multi-utilisateur | Filtrage systématique par propriétaire |
| Partages | Jeton aléatoire, hachage serveur, expiration et révocation |
| Invitations | Liaison e-mail, consommation atomique et anti-rejeu |
| Permissions | Désactivées par défaut, contrôlées par l’élève |
| API | Pydantic strict, TrustedHost, CORS et rate limiting |
| HTTP | `nosniff`, `DENY`, `no-referrer` et `no-store` |
| Audit | Instantanés minimisés sans duplication du texte santé |
| OneDrive | PKCE, state haché, jetons AES-GCM et App Folder |
| Photos | Vérification MIME, suppression EXIF, taille et dimensions limitées |
| IA | Données minimisées, sorties structurées et gardes médicales |
| PWA | Cache limité aux ressources statiques |

### Ce que Clair ne garantit pas encore

- Chiffrement de bout en bout des données synchronisées
- Chiffrement applicatif de `localStorage`
- Protection contre une personne ayant accès à un appareil déjà déverrouillé
- Certification HDS ou qualification de dispositif médical
- Protection distribuée contre les abus avec plusieurs réplicas
- Sauvegarde PostgreSQL automatisée et restauration production déjà éprouvée
- Conformité WCAG formellement auditée

Toute utilisation avec de vraies données de santé exige une analyse juridique, une revue de sécurité et une validation de l’hébergement adaptées au contexte réel.

## Déploiement

La PWA et l’API Clair sont déployées publiquement en HTTPS sur **Azure Container Apps**, dans la région France Central :

- **Application :** [`clair-web.proudmoss-95f09691.francecentral.azurecontainerapps.io`](https://clair-web.proudmoss-95f09691.francecentral.azurecontainerapps.io)
- **Santé de l’API :** [`clair-api.proudmoss-95f09691.francecentral.azurecontainerapps.io/health`](https://clair-api.proudmoss-95f09691.francecentral.azurecontainerapps.io/health)

| Composant | Déploiement actuel |
|---|---|
| PWA | Caddy non privilégié dans Azure Container Apps, de 0 à 1 réplica |
| Reverse proxy | `/v1`, `/health` et `/ready` relayés vers l’API sur la même origine |
| API | FastAPI dans Azure Container Apps, de 0 à 1 réplica |
| Image | Azure Container Registry, image immuable identifiée par SHA Git |
| Base | Neon PostgreSQL 18, région AWS Europe Francfort |
| IA distante | DeepSeek, appelée exclusivement côté serveur |
| Secrets | Références secrètes Azure et GitHub ; aucune clé dans le client |
| Disponibilité | `/health` et `/ready` exposés ; documentation API désactivée en production |
| Client Android | APK Capacitor connecté automatiquement à cette API HTTPS |

Deux tests réels contrôlés ont validé l’inscription, la connexion, l’appel à DeepSeek avec une phrase fictive, l’extraction de deux observations, la création et la résolution publique d’un lien de partage, puis la suppression des comptes temporaires. Le repli déterministe demeure disponible lorsque le fournisseur IA est indisponible.

Le frontend applique une politique CSP restrictive, autorise la caméra uniquement pour sa propre origine et empêche la mise en cache du service worker. Docker Compose reste disponible pour le développement local.

Consulter [`docs/deployment-production.md`](./docs/deployment-production.md) pour les exigences HTTPS, migrations, reverse proxy et contrôles de disponibilité.

### Application Android (APK)

Le client Android natif enveloppe la PWA avec Capacitor 8. Il conserve le fonctionnement local-first, l’import/export, les photos et le scan par caméra. Depuis la version 1.11.1, l’API Azure de production est présélectionnée automatiquement. L’utilisateur peut toujours remplacer cette adresse dans la fenêtre de connexion, sans jamais saisir de clé fournisseur dans l’application.

Chaque modification mobile sur `main` déclenche le workflow **Android APK**. La [construction validée de la version 1.11.1](https://github.com/eulogep/clair-journal-sante/actions/runs/31972661176) contient :

- `Clair-1.11.1-debug.apk`, installable directement pour les essais privés ;
- `Clair-1.11.1-debug.apk.sha256`, pour vérifier l’intégrité du fichier.

Empreinte vérifiée de l’APK 1.11.1 :

```text
SHA-256 ae7c434097d00f9e01aa3ce18189bca8bc138edb9487299a06f3b58f05590672
```

Pour un essai privé, télécharger l’artefact GitHub Actions, transférer l’APK sur le téléphone puis autoriser ponctuellement l’installation depuis cette source. L’accès au dépôt et à ses artefacts reste limité aux collaborateurs puisque le dépôt est privé.

Pour construire localement (macOS, Linux ou Windows via `tools/run-android-debug.mjs`), installer Android Studio avec le SDK Android 36 et Java 21, puis exécuter :

```bash
npm ci
npm run android:debug
```

L’APK de test est signé avec la clé de débogage Android. Une publication Google Play demandera une clé de signature de production protégée, un App Bundle signé, une fiche de confidentialité et un compte Play Console ; ces éléments ne sont volontairement ni générés ni stockés dans le dépôt.

## Sauvegarde et rollback

Les outils actuels `tools/backup_sqlite.py` et `tools/restore_sqlite.py` couvrent SQLite avec contrôle d’intégrité et manifeste SHA-256.

Pour PostgreSQL, la cible de production doit ajouter :

- un `pg_dump --format=custom` quotidien ;
- un chiffrement avant transfert ;
- un stockage objet privé ;
- une rétention contrôlée ;
- une sauvegarde avant chaque migration ;
- un test de restauration dans une base isolée ;
- des images Docker identifiées par SHA Git ;
- une révision précédente conservée pour le rollback.

Une sauvegarde non restaurée en test n’est pas considérée comme validée.

## Limites connues

- Le scan vidéo reste à stabiliser sur Brave iOS ; Safari est recommandé pour le prochain essai caméra.
- Le scanner de l’APK Android est compilé, mais son accès caméra doit encore être confirmé sur un appareil physique.
- La recherche manuelle et la saisie directe du code-barres restent disponibles.
- Les données Open Food Facts peuvent être incomplètes ou incorrectes.
- Les invitations sont copiables, mais aucun fournisseur d’e-mail transactionnel n’est configuré.
- OneDrive nécessite une application Microsoft Entra et un consentement réel.
- L’IA distante dépend de la clé, du quota et de la disponibilité du fournisseur.
- Le rate limiter applicatif est local à un processus.
- Le déploiement Azure actuel fonctionne, mais son infrastructure n’est pas encore décrite comme code reproductible dans le dépôt.
- Le projet ne fournit aucun diagnostic ou conseil médical.

Le détail vivant des restrictions se trouve dans [`docs/known-issues.md`](./docs/known-issues.md).

## Feuille de route

- [x] Journal local-first et PWA hors ligne
- [x] Comptes, PostgreSQL et synchronisation
- [x] Partages temporaires et révocables
- [x] Rôles et profils spécialisés
- [x] Relations coach–élève à permissions fines
- [x] Rapports, dashboard, objectifs et commentaires
- [x] Open Food Facts, favoris et recettes
- [x] OneDrive privé et file de photos hors ligne
- [x] Graphiques de progression
- [x] Résumés IA contrôlés
- [x] Application Android et génération automatisée d’un APK de test
- [x] PWA publique HTTPS reliée à l’API de production
- [ ] Stabilisation caméra Brave iOS
- [ ] Signature Android de production et publication Google Play
- [ ] E-mail transactionnel pour les invitations
- [ ] Infrastructure Azure Container Apps reproductible
- [ ] Sauvegarde et restauration PostgreSQL automatisées
- [ ] Audit d’accessibilité complet
- [ ] Revue OWASP ASVS/AISVS
- [ ] Qualification RGPD/HDS selon le contexte d’utilisation

## Documentation

### Produit et architecture

- [Passation Windows → Mac et prompt de reprise](./docs/MAC_MIGRATION_HANDOFF.md)
- [Vision produit](./docs/product-vision.md)
- [Périmètre MVP historique](./docs/mvp-scope.md)
- [Contexte système](./docs/architecture/system-context.md)
- [Modèle de données](./docs/architecture/data-model.md)
- [Conteneurs cibles](./docs/architecture/container-diagram.md)
- [Flux de l’agent](./docs/architecture/agent-flow.md)

### Coach–élève

- [Modèle coach–élève](./docs/coach-student-model.md)
- [Rôles et profils](./docs/architecture/roles-and-profiles.md)
- [Permissions](./docs/permissions.md)
- [Dashboard coach](./docs/coach-dashboard.md)
- [Cycle des rapports](./docs/report-lifecycle.md)
- [Objectifs et commentaires](./docs/goals-comments.md)

### Données et IA

- [Photos OneDrive](./docs/onedrive-progress-photos.md)
- [Graphiques de progression](./docs/progress-charts.md)
- [Résumés IA contrôlés](./docs/controlled-ai-summaries.md)
- [Contrat OpenAPI](./docs/api/openapi.yaml)

### Sécurité et exploitation

- [Contrôle d’accès](./docs/security/access-control.md)
- [Modèle de menaces](./docs/security/threat-model.md)
- [Classification des données](./docs/privacy/data-classification.md)
- [Modèle de consentement](./docs/privacy/consent-model.md)
- [Déploiement de production](./docs/deployment-production.md)
- [Limites connues](./docs/known-issues.md)
- [Politique de sécurité](./SECURITY.md)

### Décisions d’architecture

- [ADR-001 — PWA locale](./docs/adr/ADR-001-pwa-locale.md)
- [ADR-002 — Calculs déterministes](./docs/adr/ADR-002-calculs-deterministes.md)
- [ADR-003 — Privé par défaut](./docs/adr/ADR-003-prive-par-defaut.md)
- [ADR-004 — PostgreSQL et API](./docs/adr/ADR-004-postgresql-api.md)
- [ADR-005 — Authentification](./docs/adr/ADR-005-authentification.md)
- [ADR-006 — Open Food Facts](./docs/adr/ADR-006-open-food-facts.md)
- [ADR-007 — Liens de partage](./docs/adr/ADR-007-liens-partage.md)

## Contribuer

Lire [`CONTRIBUTING.md`](./CONTRIBUTING.md) avant toute modification.

Les règles essentielles :

1. ne jamais utiliser de données de santé réelles dans les tests ;
2. ne jamais committer de secret ;
3. préserver la confidentialité par défaut ;
4. identifier explicitement toute estimation ;
5. ajouter un test à chaque correction de parseur ou de permission ;
6. documenter toute décision touchant au partage, à l’IA ou au stockage distant.

## Licence et réutilisation

Aucune licence publique n’est actuellement définie dans ce dépôt. L’absence de fichier `LICENSE` ne vaut pas autorisation de copie, redistribution ou exploitation commerciale.

## Auteur

<div align="center">
  <p><strong>Clair est imaginé et développé par Euloge Junior MABIALA.</strong></p>
  <p>Version 2.0.0 — Journal santé privé, local-first et contrôlé.</p>
  <p><em>Observer. Comprendre. Partager seulement ce que l’on choisit.</em></p>
</div>
