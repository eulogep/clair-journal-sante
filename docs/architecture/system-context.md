# Contexte système

## Application actuelle

```text
Utilisateur
   │ saisie et consentement
   ▼
PWA Clair dans le navigateur
   ├── parseur déterministe
   ├── calculateur nutritionnel
   ├── localStorage
   ├── export ou partage déclenché par l’utilisateur
   └── synchronisation volontaire
              │ HTTPS en production
              ▼
        API FastAPI
           ├── authentification
           ├── isolation par propriétaire
           ├── audit et idempotence
           └── SQLAlchemy → PostgreSQL
```

Sans activation explicite, aucune donnée du journal local n’est envoyée à l’API.

## Cible ultérieure

```text
Web/PWA ── API FastAPI ── PostgreSQL
                ├──────── stockage objet privé
                ├──────── moteur nutritionnel
                └──────── orchestrateur IA à outils structurés
```

FastAPI, SQLAlchemy, les migrations et les tests d’isolation sont implémentés. PostgreSQL reste la cible d’exécution partagée ; SQLite en mémoire est réservé aux tests.
