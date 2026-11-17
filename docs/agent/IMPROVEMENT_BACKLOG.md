# Backlog d'amélioration

Classé par priorité, puis par rapport valeur/risque. « Humain » signale qu'une décision ou
un accès humain est nécessaire.

## P0 — Sécurité et intégrité

1. **Appliquer la migration `0011` en production avant le déploiement de l'API** (humain).
   Sans elle, la nouvelle image refusera le trafic (`/ready` 503). Voir `NEXT_STEPS.md`.
2. **Exercice de restauration Neon réellement testé** (humain : accès Neon). Restaurer sur
   une branche isolée, rejouer `alembic current` et `/ready`, mesurer le temps de
   restauration, puis documenter la rétention de l'historique (PITR) du forfait Neon.
3. **Tester les migrations sur PostgreSQL en CI** : ajouter un service `postgres:18` et y
   rejouer upgrade/check/downgrade. Le dialecte de production n'est aujourd'hui jamais
   testé. À valider sur une PR, car un écart de type JSON/JSONB pourrait apparaître.
4. **Limiteur de débit partagé** : il est en mémoire, par processus. Suffisant à 1 réplica,
   insuffisant si le nombre de réplicas augmente.
5. **Retirer la tolérance « connexion récente »** de `DELETE /v1/account` quand plus aucun
   client 1.11.x ne circule (D4).

## P1 — Fiabilité

1. **Conflits multi-appareils sur `PATCH /v1/entries`** : c'est le dernier écrit qui gagne,
   silencieusement. Proposition : le client envoie l'`updated_at` connu, le serveur répond
   409 s'il diffère, et le client garde les deux versions avec un choix explicite.
2. **Historique au-delà de 100 jours** : `listDays(100)` ne récupère que les 100 derniers
   jours. Un nouvel appareil ne voit pas l'historique ancien. Ajouter une pagination
   (`before=`).
3. **Import JSON et doublons** : `validateImport` retire `remoteId`. Les entrées venues d'un
   autre appareil (dont l'identifiant local est l'identifiant distant) sont recréées au
   serveur. Utiliser l'identifiant distant comme clé de déduplication.
4. **Test de synchronisation de bout en bout dans la CI** : le script Playwright de
   `VALIDATION.md` pourrait devenir un job CI (API SQLite et PWA statique).
5. **Tests sur appareils réels** (humain) : APK Android, puis Safari et Brave sur iPhone,
   caméra et scanner (priorité de la passation).
6. **Réparer Python 3.13 sur le Mac de développement** : `brew reinstall expat python@3.13`.

## P2 — Expérience utilisateur et maintenabilité

1. `app.js` est écrit en lignes très longues et compactes, ce qui le rend difficile à
   relire et à tester. Le découper progressivement en modules (`sync.js`, `parser.js`)
   sans changer de framework.
2. Audit d'accessibilité : focus dans les `<dialog>`, contrastes, annonces `aria-live`
   des toasts (actuellement `role=status`, à vérifier).
3. Indicateur visible « N modifications en attente de synchronisation ».
4. Remplacer les `confirm()` restants (suppression des données locales) par des
   dialogues cohérents.
5. Avertissements de dépréciation de test (`httpx` avec Starlette `TestClient`) à
   traiter lors d'une mise à jour de dépendances.

## P3 — Capacités

1. Extraction : afficher la source et la confiance de chaque valeur extraite avant
   enregistrement.
2. Tendances personnelles descriptives (régularité du sommeil, constance des rapports),
   sans interprétation médicale.
3. E-mail transactionnel pour les invitations (humain : choix du fournisseur).
