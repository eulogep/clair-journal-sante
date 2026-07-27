# Conteneurs cibles

| Conteneur | Responsabilité | Données sensibles |
|---|---|---|
| PWA web | Saisie, journal, consentement, visualisation | Oui |
| API FastAPI | Autorisation, validation, transactions | Oui |
| Agent worker | Classification et extraction structurée | Texte minimal nécessaire |
| Nutrition engine | Calculs déterministes | Aliments et quantités |
| PostgreSQL | Données métier et audit | Oui, chiffrées au repos |
| Stockage objet | Photos et exports temporaires | Oui, accès privé |
| Redis/worker | Tâches temporaires | Minimisation stricte |

Le prototype regroupe actuellement l’interface, le parseur et le stockage dans le navigateur.
