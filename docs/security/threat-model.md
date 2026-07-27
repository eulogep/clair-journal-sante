# Modèle de menaces

## Actifs

Journal, symptômes, poids, export JSON, historique d’audit et consentement.

## Menaces principales

| Menace | Mesure actuelle | Mesure cible |
|---|---|---|
| Accès à un appareil déverrouillé | Aucune protection applicative | session et verrouillage |
| Script tiers malveillant | aucun script tiers | CSP stricte et SRI |
| Export récupéré | avertissement documentaire | export chiffré optionnel |
| Partage excessif | cases privées décochées | profils et révocation |
| Doublon | fenêtre d’idempotence | clé serveur unique |
| Altération du stockage local | taille, dates et entrées validées à l’import | schéma versionné et signé |

Le stockage local n’est pas présenté comme un chiffrement. Une version multi-utilisateur nécessite une revue OWASP ASVS et AISVS.
