# Objectifs, tâches et commentaires

## Objectifs partagés

Un objectif appartient à un coach et à un élève déjà liés. Le coach peut le
créer, le modifier et lui ajouter des tâches uniquement lorsque la relation est
`accepted` et que l’élève maintient `can_assign_goals`.

Les statuts sont `draft`, `active`, `completed`, `cancelled` et `expired`. Une
date cible passée rend un objectif actif effectivement expiré. Les priorités
`low`, `medium` et `high` servent seulement à organiser le suivi ; elles ne
constituent jamais une alerte médicale.

L’élève peut consulter l’historique des objectifs qui lui ont été attribués.
Une relation révoquée ou une permission retirée bloque immédiatement toute
nouvelle action partagée.

## Tâches et validations

Une tâche appartient à un objectif. Sa fréquence est descriptive et peut être
associée à une valeur cible et une unité. L’endpoint public de validation est
réservé à l’élève propriétaire et enregistre la source `manual`.

La contrainte unique `(task_id, student_id, completion_date)` rend une seconde
validation du même jour idempotente. La progression du MVP correspond à la
part des tâches possédant au moins une validation ; elle ne mesure pas un
résultat de santé.

## Commentaires de rapport

Un commentaire est lié par identifiant au rapport quotidien finalisé. Le coach
doit cumuler son rôle serveur, une relation acceptée, `can_comment` et au moins
une permission de lecture du journal. Il voit, modifie et supprime uniquement
ses propres commentaires.

La suppression est logique afin de préserver un historique minimal d’audit,
mais le commentaire supprimé n’est plus retourné. L’élève voit les commentaires
actifs de son rapport et reçoit une notification générique.

Les notifications `goal_assigned`, `task_completed` et `coach_comment_added`
n’incluent ni titre d’objectif, ni tâche, ni texte de commentaire, ni mesure de
santé.

## Endpoints

```text
POST   /v1/goals
GET    /v1/goals
PATCH  /v1/goals/{goal_id}
POST   /v1/goals/{goal_id}/tasks
POST   /v1/tasks/{task_id}/complete

POST   /v1/reports/{report_id}/comments
GET    /v1/reports/{report_id}/comments
PATCH  /v1/comments/{comment_id}
DELETE /v1/comments/{comment_id}
```

## Migration et rollback

La migration `0009_goals_tasks_comments` crée `goals`, `tasks`,
`task_completions` et `coach_comments`, leurs clés étrangères, index,
contraintes de statut et contraintes d’unicité. Le downgrade supprime les tables
dans l’ordre inverse de leurs dépendances. En production, effectuer une
sauvegarde PostgreSQL vérifiée avant tout downgrade, car les données de cette
phase seraient supprimées.
