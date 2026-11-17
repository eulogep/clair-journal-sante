# Décisions techniques

## D1 — Travailler depuis `origin/main`, pas depuis la copie locale

La copie locale n'avait pas de remote et avait 15 commits de retard. Améliorer cette
version aurait produit un historique divergent. Décision : ajouter `origin`, brancher
`agent/autonomous-hardening` depuis `origin/main`, et retirer le suivi automatique de
`main` (`--unset-upstream`) pour qu'aucun `git push` accidentel ne vise `main`, qui
déclenche la CI et la construction Android.

## D2 — Synchronisation : appliquer chaque résultat à l'état courant

Alternatives envisagées :

- **Fusion à trois voies en fin de synchro.** Rejetée : plus de code, et des cas ambigus
  (import, effacement).
- **Verrou empêchant la saisie pendant la synchro.** Rejetée : dégrade l'usage hors ligne
  et lors des démarrages à froid.
- **Retenue : lecture-modification-écriture synchrone après chaque réponse réseau.**
  JavaScript étant monothread, aucune saisie ne peut s'intercaler entre `get()` et `save()`.
  Une empreinte de contenu détecte les modifications concurrentes, qui restent alors
  `dirty`. Un champ `generation`, posé par l'import, et la disparition de la clé de
  stockage (effacement volontaire) interrompent la synchro au lieu de mélanger deux jeux
  de données.

## D3 — Révocation des jetons par horodatage, sans liste noire

Ajout de `users.credentials_changed_at` et d'une revendication `iat_ms` dans le jeton.
Tout jeton émis avant le dernier changement est refusé. C'est une colonne nullable, sans
table supplémentaire ni stockage côté serveur. Les jetons existants (sans `iat_ms`) restent
valides jusqu'au premier changement de mot de passe, donc pas de déconnexion massive au
déploiement.

## D4 — Suppression de compte : compatibilité contrôlée

Exiger le mot de passe aurait cassé la suppression depuis l'APK 1.11.1 installé, qui
n'envoie pas de corps. Compromis retenu : sans corps, la suppression n'est acceptée que
si le jeton a moins de 5 minutes. L'ancien client affiche déjà le message d'erreur du
serveur (« reconnecte-toi puis réessaie »). Il faudra retirer cette tolérance quand plus
aucun client 1.11.x ne sera en circulation.

## D5 — Garde de schéma dans `/ready` plutôt que des migrations au démarrage

Exécuter `alembic upgrade` au démarrage du conteneur pose problème : avec plusieurs
réplicas, plusieurs migrations peuvent tourner en concurrence, et une migration non
vérifiée s'appliquerait sans intervention humaine. Décision : conserver la migration
manuelle, mais faire échouer la disponibilité en production si la révision ne correspond
pas, et tester que `SCHEMA_REVISION` égale la tête Alembic.

## D6 — Unicité portée par contrainte, pas par index unique

Les migrations créent une `UniqueConstraint` et un index simple. Décision : faire suivre
ce schéma aux modèles plutôt que l'inverse, car cela évite toute migration de production
pour un écart sans effet sur la sécurité.

## D7 — Pas de bump de version applicative

Le numéro (APK `versionName`, artefacts CI, README) relève d'une publication. Les
changements sont listés sous « Non publié » dans `CHANGELOG.md`.
