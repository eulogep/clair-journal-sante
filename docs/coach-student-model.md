# Modèle coach–élève

## Invitation

Seul un utilisateur dont le rôle serveur est `coach` peut créer une invitation.
Le serveur génère un jeton aléatoire de 32 octets, retourne le lien une seule
fois et conserve uniquement son SHA-256.

Le lien utilise le fragment `#invite=` afin que le jeton ne soit pas envoyé dans
les journaux HTTP. Pour le résoudre, l’élève doit être authentifié avec
exactement l’adresse invitée. Une erreur générique est retournée pour un jeton
inconnu, expiré, révoqué, refusé, consommé ou associé à un autre compte.

La consommation utilise un verrou de ligne sur PostgreSQL. L’acceptation,
l’horodatage de l’invitation, la relation et les permissions sont validés dans
une seule transaction. Le rejeu est ensuite refusé.

## Relation

Une seule relation est conservée par paire coach–élève. Elle ne devient active
qu’après acceptation. Une nouvelle invitation explicitement acceptée peut
réactiver une relation précédemment révoquée.

Le coach et l’élève peuvent révoquer la relation. La vérification du statut
`accepted` est effectuée à chaque lecture, donc la révocation est immédiate.

## Accès aux données

La lecture d’une journée par un coach vérifie successivement :

1. la session et le rôle `coach` ;
2. l’identifiant exact de l’élève demandé ;
3. l’existence d’une relation acceptée ;
4. les permissions actuelles ;
5. la catégorie de chaque entrée.

Le texte source n’est jamais renvoyé au coach. Les valeurs sont limitées à la
liste sûre déjà utilisée pour les partages publics.

Les objectifs et commentaires ajoutent une seconde vérification de capacité :
`can_assign_goals` ou `can_comment`. Un commentaire exige aussi une permission
de lecture réelle du rapport. L’identifiant seul d’un objectif, d’une tâche,
d’un commentaire ou d’un rapport ne permet jamais de contourner la relation.
