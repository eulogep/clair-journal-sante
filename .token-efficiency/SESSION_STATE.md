# État de reprise — Clair

Dernière mise à jour : 2026-09-04

## Point de départ fiable

- Dépôt privé : `eulogep/clair-journal-sante`
- Branche de référence : `main`
- Commit observé : `4e15223` (`Documenter la PWA publique (#8)`)
- Version applicative : `1.11.1`
- PWA : https://clair-web.proudmoss-95f09691.francecentral.azurecontainerapps.io
- API : https://clair-api.proudmoss-95f09691.francecentral.azurecontainerapps.io
- Guide complet : `docs/MAC_MIGRATION_HANDOFF.md`

Toujours exécuter `git status -sb`, `git log -5 --oneline` et `git pull --ff-only`
avant de considérer ce snapshot comme actuel.

## Session agent du 2026-11-17 (Mac)

- Branche locale `agent/autonomous-hardening` (depuis `origin/main` `90a2844`), non poussée.
- Corrigé : perte de saisies pendant la synchronisation, session expirée bloquante.
- Ajouté : changement de mot de passe avec révocation des sessions, suppression de compte
  confirmée par mot de passe, garde de schéma `/ready`.
- **Migration `0011` à appliquer avant de déployer l'API** (ordre dans
  `docs/deployment-production.md`).
- État détaillé, décisions, validations et backlog : `docs/agent/`.

## Dernier jalon terminé

La PWA publique a été déployée dans Azure Container Apps. Le reverse proxy Caddy
sert l’interface et relaie `/v1`, `/health` et `/ready` vers l’API. Un test de
production a validé inscription, création et résolution publique d’un partage,
puis suppression du compte temporaire. Un autre test avait validé un véritable
appel DeepSeek et l’extraction de deux observations.

## Prochaine priorité recommandée

Valider l’application sur de vrais appareils : APK Android puis Safari/Brave sur
iPhone, avec une attention particulière à l’autorisation caméra et au scanner de
codes-barres. Ne commencer Google Play qu’après ce test.

## Travail restant

1. Test physique Android et correction caméra/scanner.
2. Stabilisation caméra sur iPhone, notamment Brave.
3. Signature Android de production, AAB et test fermé Google Play.
4. E-mail transactionnel pour les invitations.
5. Sauvegarde Neon automatisée et restauration réellement testée.
6. Infrastructure Azure reproductible et déploiement/rollback automatisés.
7. Configuration Microsoft Entra/OneDrive si les photos cloud sont requises.
8. Audits accessibilité, OWASP, RGPD et analyse HDS selon l’usage.

## Sécurité et état local

- Ne jamais afficher, copier dans un prompt ou committer `.env`, `DATABASE_URL`,
  `DEEPSEEK_API_KEY`, `TOKEN_SECRET`, jetons GitHub/Azure ou clés de signature.
- Les secrets existent déjà dans GitHub Secrets et Azure ; vérifier uniquement
  leur présence ou leurs références, jamais leurs valeurs.
- Sur l’ancien Windows, `android/app/capacitor.build.gradle` et
  `android/capacitor.settings.gradle` apparaissaient modifiés après la synchro
  Capacitor, et `skill/` était non suivi. Ne pas les committer sans diff utile.
- Ne jamais utiliser `git add -A` dans un arbre de travail mixte.
