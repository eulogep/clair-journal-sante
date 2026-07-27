# Classification des données

| Classe | Exemples | Règle par défaut |
|---|---|---|
| Sensible | poids, sommeil, alimentation, activité | privée |
| Très sensible | digestion, symptômes, selles, notes personnelles | privée et exclue du partage |
| Technique | version, horodatage, identifiant local | minimisée |
| Partageable | résumé nutritionnel agrégé | action explicite |

Le prototype n’utilise aucune télémétrie. Les exports contiennent les données sensibles et doivent être protégés par l’utilisateur.
