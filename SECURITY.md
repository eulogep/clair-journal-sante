# Sécurité

Ce dépôt est un journal de santé avec authentification et backend. Il ne constitue
pas un dossier médical certifié et ne fournit aucun diagnostic.

## Signaler un problème

Ne publiez pas de données de santé, de jetons ou de captures sensibles dans une issue publique. Transmettez uniquement une reproduction anonymisée au mainteneur du projet.

## Garanties actuelles

- Aucun service tiers ou outil analytique
- Consentement local préalable
- Authentification par jeton signé et mots de passe dérivés par PBKDF2
- Partage explicite, limité, temporaire et révocable
- Jetons de partage conservés uniquement sous forme hachée
- En-têtes HTTP défensifs, validation des hôtes et limitation anti-abus
- Audit des modifications et historique minimal des accès partagés
- Prévention des doublons récents

## Non garanti

- Chiffrement applicatif du stockage local
- Protection contre un utilisateur ayant accès à l’appareil
- Chiffrement de bout en bout des données synchronisées
- Certification d’hébergement de données de santé
- Protection distribuée contre les abus sans limiteur au niveau du reverse proxy

La procédure de mise en production et de sauvegarde se trouve dans
`docs/deployment-production.md`.
