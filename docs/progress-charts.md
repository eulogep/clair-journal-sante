# Graphiques de progression

## Calcul

Les graphiques sont calculés à la demande depuis `days`, `entries`, `goals` et
`task_completions`. Aucune valeur agrégée n’est persistée.

Périodes disponibles : 7, 30 et 90 jours. Chaque réponse contient tous les jours
de la période. Une donnée absente vaut `null`, tandis que les séries de comptage
utilisent zéro lorsque l’événement n’a réellement pas eu lieu.

| Série | Calcul quotidien |
|---|---|
| Poids | dernière mesure du jour |
| Calories, protéines, glucides, lipides | somme des repas |
| Hydratation | somme des millilitres déclarés |
| Sommeil | somme des heures déclarées |
| Activité | somme des minutes déclarées |
| Énergie | moyenne des scores déclarés |
| Rapports | nombre de rapports finalisés |
| Objectifs | objectifs passés à `completed` |
| Tâches | validations du jour |

Les graphiques sont descriptifs. Ils ne produisent aucun diagnostic, score de
santé, objectif automatique ou interprétation médicale.

## Autorisation coach

Le rôle coach ne suffit jamais. L’API exige une relation `accepted` et
`student_id`. Les correspondances sont :

- nutrition → calories, protéines, glucides et lipides ;
- poids → poids ;
- hydratation → hydratation ;
- sommeil → sommeil ;
- activité → activité ;
- bien-être → énergie ;
- au moins une permission de rapport → fréquence des rapports ;
- `can_assign_goals` → objectifs et tâches attribués par ce coach.

Seuls les rapports `completed` ou `reviewed` contribuent aux séries coach. Un
retrait de permission ou une révocation de relation prend effet à la requête
suivante.

## Frontend et mode hors ligne

Le frontend produit des SVG natifs, accessibles et responsive. Il ne charge
aucune bibliothèque de graphiques. Lorsque l’API est indisponible pour l’élève,
les séries compatibles sont recalculées depuis le journal local. Aucun repli
local n’est utilisé pour un coach.
