# ADR-005 — Comptes locaux temporaires, OIDC cible

Statut : provisoire.

Le backend MVP utilise PBKDF2-HMAC-SHA256 et des jetons HMAC courts afin de tester l’isolation des données. La production devra déléguer l’authentification à un fournisseur OIDC, gérer la révocation et renforcer les sessions.

La logique d’autorisation reste interne : chaque requête filtre les objets par `user_id`, indépendamment du mécanisme d’authentification.
