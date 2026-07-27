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
| `can_comment` | futurs commentaires |
| `can_assign_goals` | futurs objectifs |

Les trois dernières capacités sont persistées dès maintenant mais leurs
fonctionnalités arrivent dans les phases correspondantes. Leur présence ne
donne encore accès à aucun endpoint supplémentaire.

Une permission retirée est utilisée dès la requête suivante. Une relation
révoquée rend toutes les permissions inopérantes.

La relecture d’un rapport exige en plus une session coach valide, une relation
`accepted`, le bon `student_id` et au moins une permission correspondant à une
catégorie du journal (`can_view_nutrition` à `can_view_notes`). La permission
future `can_view_progress_photos` ne donne pas, à elle seule, accès à la
relecture d’un rapport quotidien.
