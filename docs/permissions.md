# Permissions coach–élève

Toutes les permissions sont désactivées par défaut et appartiennent à la
relation. L’élève les choisit à l’acceptation et peut les modifier ensuite. Le
coach ne dispose d’aucune route pour les augmenter.

| Permission | Donnée ou capacité |
|---|---|
| `can_view_nutrition` | repas et totaux nutritionnels autorisés |
| `can_view_activity` | activité |
| `can_view_hydration` | hydratation |
| `can_view_sleep` | sommeil |
| `can_view_weight` | poids |
| `can_view_wellbeing` | bien-être déclaré |
| `can_view_digestion` | digestion déclarée |
| `can_view_symptoms` | symptômes déclarés |
| `can_view_notes` | notes libres |
| `can_view_progress_photos` | futures photos de progression |
| `can_comment` | commentaires du coach sur les rapports finalisés autorisés |
| `can_assign_goals` | objectifs, tâches et suivi des validations |

La permission photo reste préparatoire à la phase OneDrive. Les deux autres
capacités activent les endpoints de la phase 6, toujours avec une relation
`accepted` et une vérification du propriétaire à chaque requête.

Une permission retirée est utilisée dès la requête suivante. Une relation
révoquée rend toutes les permissions inopérantes.

La relecture d’un rapport exige en plus une session coach valide, une relation
`accepted`, le bon `student_id` et au moins une permission correspondant à une
catégorie du journal (`can_view_nutrition` à `can_view_notes`). La permission
future `can_view_progress_photos` ne donne pas, à elle seule, accès à la
relecture d’un rapport quotidien.

Un commentaire exige à la fois `can_comment` et au moins une permission de
lecture du rapport. Un objectif exige `can_assign_goals`. Le retrait d’une de
ces permissions bloque dès la requête suivante les créations, modifications et
validations partagées concernées.
