# Contrôle d’accès

## Mode local

Le navigateur constitue l’unique frontière. Il n’existe ni compte ni séparation multi-utilisateur. Aucun identifiant dans une URL ne donne accès à une donnée.

## Cible

- Authentification OIDC
- Autorisation objet par propriétaire
- Refus par défaut
- Relations coach–élève avec permissions explicites et révocables
- Liens de partage à portée limitée, expiration et révocation
- Journalisation des lectures et modifications sensibles
- Tests systématiques d’accès croisé

## Backend actuellement implémenté

- Jeton Bearer signé et expirant
- Rôles `student`, `coach` et `admin` sur la table utilisateur existante
- Inscription toujours créée comme `student` ; tout champ `role` fourni par le client est refusé
- Mise à jour d’un profil uniquement lorsque son type correspond au rôle serveur
- Aucune route cliente pour modifier son propre rôle
- Filtre `user_id` sur chaque lecture et écriture métier
- Réponse `404` pour un objet appartenant à un autre utilisateur
- Suppression en cascade du compte
- Tests d’accès croisé sur lecture, modification et suppression

L’OIDC, la révocation des sessions, le mécanisme opérateur d’attribution des
rôles et les permissions de relation coach–élève restent à finaliser avant la
production. Le rôle seul ne donne actuellement aucun accès au journal d’un
autre compte.

Le support ne doit jamais recevoir un accès implicite au contenu du journal.
