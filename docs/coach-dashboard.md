# Dashboard coach

## Périmètre

Le dashboard est une vue complémentaire du journal existant. Il ne crée aucun
stockage de santé et ne modifie aucune entrée élève. Toutes ses valeurs sont
calculées à la requête depuis les relations, invitations, rapports, entrées et
notifications existants.

L’endpoint est `GET /v1/coach/dashboard`. Il exige une session valide avec le
rôle `coach`.

## Définitions

- `total_students` : relations actuellement `accepted`.
- `active_students_7` : élèves autorisés ayant au moins un rapport finalisé dans
  les sept derniers jours, jour courant inclus.
- `pending_invitations` : invitations actives, non expirées et non consommées.
- `completed_reports_7` : rapports `completed` ou `reviewed` sur sept jours.
- `unreviewed_reports` : rapports encore dans l’état `completed`.
- `unread_notifications` : notifications internes non lues du coach.
- `completed_days_7` : nombre de dates distinctes avec rapport finalisé.

Un rapport `draft` ou `reopened` est exclu du dashboard et son contenu renvoie
une réponse générique indisponible lorsqu’un coach tente un accès direct.

## Filtrage

Une relation acceptée permet d’afficher l’élève dans la liste, mais aucune
métrique de journal n’est calculée sans permission `can_view_*` correspondant à
une catégorie existante.

Les métriques sont indépendantes :

- le dernier poids exige `can_view_weight` ;
- le sommeil moyen exige `can_view_sleep` ;
- la dernière activité exige `can_view_activity` ;
- l’existence et le statut des rapports exigent au moins une permission de
  lecture du journal.

Une modification de permission ou une révocation prend effet à la requête
suivante. Les réponses ne contiennent jamais le texte source des entrées.

## Interface

La navigation « Élèves » est affichée uniquement pour un compte coach. Les
cartes sont responsive et utilisent des initiales tant que les photos de profil
ne sont pas implémentées. Un coach peut ouvrir un rapport finalisé puis le
marquer comme relu depuis la vue existante.

Les objectifs et tâches sont accessibles depuis la vue dédiée « Objectifs ».
Les commentaires se consultent dans chaque rapport autorisé. Les photos ne sont
pas affichées avec des valeurs fictives et restent prévues pour la phase
OneDrive.
