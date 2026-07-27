# Cycle de vie du rapport journalier

## États

`draft` est l’état initial et reste modifiable. `completed` signifie que l’élève
a explicitement terminé le rapport. `reviewed` signifie qu’un coach autorisé l’a
consulté. `reopened` signifie que l’élève a rouvert un rapport terminé ou relu.

Les anciens états `open` et `closed` sont convertis respectivement en `draft` et
`completed` par la migration `0008`. L’ancien endpoint de statut reste une
couche de compatibilité, mais ne permet jamais au client d’attribuer `reviewed`.

## Transitions autorisées

| Acteur | Départ | Action | Arrivée |
| --- | --- | --- | --- |
| Élève propriétaire | `draft` ou `reopened` | compléter | `completed` |
| Coach autorisé | `completed` | relire | `reviewed` |
| Élève propriétaire | `completed` ou `reviewed` | rouvrir | `reopened` |

Répéter une complétion, une relecture ou une réouverture déjà appliquée retourne
le même résultat sans créer de notification supplémentaire.

## Autorisation de relecture

Le rôle `coach` ne suffit jamais. Le serveur exige simultanément :

- une session valide avec le rôle coach ;
- une relation `accepted` avec l’identifiant exact de l’élève ;
- au moins une permission de lecture `can_view_*` active ;
- un rapport existant dans l’état `completed`.

Une relation révoquée, une absence de permission, un autre élève ou un rapport
encore modifiable produisent un refus contrôlé.

Le contenu d’un rapport `draft` ou `reopened` est également exclu du dashboard
et des lectures coach. Il redevient consultable uniquement après une nouvelle
complétion explicite par l’élève.

## Notifications

Les notifications sont créées côté serveur dans la même transaction que
l’action métier. Elles utilisent une contrainte d’unicité par destinataire,
type et objet lié. Leur titre et leur corps restent génériques : aucun repas,
symptôme, poids, texte source ou autre contenu de santé n’y est copié.

La lecture et le marquage comme lu sont toujours filtrés par le destinataire
authentifié.
