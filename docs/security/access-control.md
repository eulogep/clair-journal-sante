# Contrôle d’accès

## Mode local

Le navigateur constitue l’unique frontière. Il n’existe ni compte ni séparation multi-utilisateur. Aucun identifiant dans une URL ne donne accès à une donnée.

## Cible

- Authentification OIDC
- Autorisation objet par propriétaire
- Refus par défaut
- Rôles séparés pour administration et support
- Liens de partage à portée limitée, expiration et révocation
- Journalisation des lectures et modifications sensibles
- Tests systématiques d’accès croisé

## Backend actuellement implémenté

- Jeton Bearer signé et expirant
- Filtre `user_id` sur chaque lecture et écriture métier
- Réponse `404` pour un objet appartenant à un autre utilisateur
- Suppression en cascade du compte
- Tests d’accès croisé sur lecture, modification et suppression

L’OIDC, la révocation des sessions et les rôles d’administration restent à implémenter avant la production.

Le support ne doit jamais recevoir un accès implicite au contenu du journal.
