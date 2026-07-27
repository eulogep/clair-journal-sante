# Classification des données

| Classe | Exemples | Règle par défaut |
|---|---|---|
| Sensible | poids, sommeil, alimentation, activité | privée |
| Très sensible | digestion, symptômes, selles, notes personnelles | privée et exclue du partage |
| Très sensible | photos de progression et notes associées | privée, OneDrive App Folder, permission explicite |
| Technique | version, horodatage, identifiant local | minimisée |
| Partageable | résumé nutritionnel agrégé | action explicite |

Le prototype n’utilise aucune télémétrie. Les exports contiennent les données sensibles et doivent être protégés par l’utilisateur.

Les fichiers photo ne sont pas inclus dans l’export JSON et ne sont pas copiés
dans la base Clair. Les métadonnées techniques et identifiants OneDrive opaques
restent en base pour permettre l’autorisation, l’idempotence et la suppression.
