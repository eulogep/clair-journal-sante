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
- Invitation liée à l’adresse e-mail du compte élève et consommée sous verrou
- Jeton d’invitation fort, haché, expirant, révocable et non rejouable
- Relation coach–élève unique et obligatoirement `accepted` avant toute lecture
- Douze permissions persistantes modifiables uniquement par l’élève
- Filtrage de chaque entrée avant une réponse destinée au coach
- Relecture d’un rapport uniquement avec une relation acceptée, le bon élève et au moins une permission `can_view_*`
- Rapport brouillon ou rouvert impossible à marquer comme relu
- Contenu d’un rapport brouillon ou rouvert absent des lectures et agrégats coach
- Métriques du dashboard filtrées séparément par permission, sans déduire une valeur masquée
- Objectifs limités au coach propriétaire, à la relation acceptée et à `can_assign_goals`
- Commentaires limités au rapport finalisé, au coach propriétaire et à `can_comment`
- Photos coach limitées à la relation acceptée et à `can_view_progress_photos`
- Poids associé à une photo masqué sans `can_view_weight`
- Contenu OneDrive servi par proxy privé sans URL permanente ni jeton client
- Jetons OAuth chiffrés côté serveur et supprimés lors d’une révocation détectée
- Séries coach recalculées uniquement pour une relation acceptée et le bon élève
- Nutrition, poids, sommeil, activité, hydratation et bien-être filtrés séparément
- Rapports brouillons ou rouverts exclus de toutes les séries coach
- Objectifs et tâches visibles dans les graphiques uniquement pour leur coach auteur
- Validation de tâche réservée à l’élève ciblé et idempotente par date
- Notifications filtrées par leur `recipient_id`, avec réponse `404` pour tout autre compte
- Filtre `user_id` sur chaque lecture et écriture métier
- Réponse `404` pour un objet appartenant à un autre utilisateur
- Suppression en cascade du compte
- Tests d’accès croisé sur lecture, modification et suppression

L’OIDC, la révocation des sessions, l’envoi automatique des invitations par
e-mail et l’interface complète du dashboard coach restent à finaliser avant la
production. Le rôle seul ne donne aucun accès au journal d’un autre compte.

Le support ne doit jamais recevoir un accès implicite au contenu du journal.
