# Passation Windows → Mac — projet Clair

Ce document permet à une nouvelle installation d’Antigravity/Codex de reprendre
le projet sans dépendre de l’historique local de l’ancien ordinateur. Il ne
contient volontairement aucun secret.

## 1. Source de vérité

Le code, la documentation et cette passation doivent être récupérés depuis le
dépôt GitHub privé :

```text
https://github.com/eulogep/clair-journal-sante
```

État observé le 4 septembre 2026 :

- branche : `main` ;
- commit : `4e15223` — `Documenter la PWA publique (#8)` ;
- version applicative : `1.11.1` ;
- CI web/API et construction Android validées au dernier jalon ;
- PWA publique : https://clair-web.proudmoss-95f09691.francecentral.azurecontainerapps.io ;
- santé API : https://clair-api.proudmoss-95f09691.francecentral.azurecontainerapps.io/health.

Un commit peut avoir été ajouté après cette date. Le nouvel agent doit vérifier
GitHub et ne pas traiter le SHA ci-dessus comme une vérité permanente.

## 2. Installation sur le Mac

Installer au minimum Git, GitHub CLI, Node.js 24, Python 3.13 et Docker Desktop.
Pour reconstruire Android, ajouter Android Studio, le SDK Android 36 et Java 21.
Azure CLI est nécessaire uniquement pour administrer le déploiement.

```bash
gh auth login
az login
git clone https://github.com/eulogep/clair-journal-sante.git
cd clair-journal-sante
git switch main
git pull --ff-only
git status -sb
git log -5 --oneline --decorate
```

Ne pas migrer les jetons de session GitHub/Azure depuis Windows. Se reconnecter
proprement sur le Mac. Ne pas copier aveuglément un `.env` : les secrets de
production restent dans les gestionnaires GitHub et Azure.

## 3. Architecture réellement déployée

| Élément | État actuel |
|---|---|
| PWA | `clair-web`, Azure Container Apps, France Central, HTTPS public |
| Reverse proxy | Caddy non privilégié, `/v1`, `/health` et `/ready` vers l’API |
| API | `clair-api`, FastAPI dans Azure Container Apps |
| Environnement Azure | `clair-production-env` dans `clair-production-rg` |
| Registre | Azure Container Registry `ca05b537feecacr` |
| Image web déployée | `clair-web:130d299` |
| Image API déployée au dernier contrôle | `clair-api:cfcdc63` |
| Base | Neon PostgreSQL 18, Francfort, projet `still-cherry-58706350` |
| IA | DeepSeek côté serveur, avec repli déterministe |
| Capacité | 0 à 1 réplica par Container App pour limiter les coûts |
| Android | APK de test 1.11.1, Capacitor 8.5.0 |

Les noms ci-dessus ne sont pas des secrets. Les valeurs de connexion, clés et
jetons le sont et ne doivent jamais être imprimées.

## 4. Secrets à retrouver sans les révéler

Dans GitHub Secrets :

- `DATABASE_URL` ;
- `DEEPSEEK_API_KEY` ;
- `TOKEN_SECRET`.

Dans les variables GitHub :

- `NEON_PROJECT_ID`.

Dans Azure Container Apps, l’API référence les secrets :

- `database-url` ;
- `deepseek-api-key` ;
- `token-secret`.

Le nouvel agent peut vérifier que ces noms existent, mais il ne doit ni demander
leurs valeurs dans le chat, ni les écrire dans un fichier suivi par Git.

## 5. Ce qui a déjà été validé

- migrations Alembic appliquées jusqu’à `0010_onedrive_photos` ;
- Neon accessible avec le pilote psycopg 3 corrigé ;
- `/health` et `/ready` en production ;
- `/docs`, `/redoc` et `/openapi.json` désactivés en production ;
- en-têtes de sécurité et HTTPS vérifiés ;
- inscription, connexion et suppression d’un compte temporaire ;
- véritable appel DeepSeek avec la phrase fictive « J’ai dormi 8 heures et marché
  30 minutes aujourd’hui » ;
- fournisseur `deepseek`, modèle `deepseek-v4-pro`, deux observations extraites ;
- création d’un partage via la PWA, URL sur `clair-web`, résolution publique et
  suppression du compte temporaire ;
- APK 1.11.1 construit par GitHub Actions et empreinte SHA-256 vérifiée.

## 6. Ce qui reste à faire, dans l’ordre

### Priorité 1 — appareils réels

Installer l’APK sur Android et vérifier inscription, connexion, synchronisation,
DeepSeek, produits, photos, parcours coach–élève, caméra et scanner. Refaire ensuite
le test sur Safari et Brave iPhone. La recherche manuelle de produit fonctionne,
mais le scan vidéo reste le principal point non validé.

### Priorité 2 — distribution Android

Après validation physique, créer une clé de signature protégée, produire un AAB,
préparer la fiche de confidentialité et lancer un test fermé Google Play. Ne jamais
committer la clé de signature ni ses mots de passe.

### Priorité 3 — exploitation

- sauvegardes Neon automatisées avec rétention ;
- exercice réel de restauration dans une base isolée ;
- infrastructure Azure décrite comme code ;
- déploiement et rollback automatisés ;
- surveillance, alertes de disponibilité et budget Azure.

### Priorité 4 — services et conformité

- fournisseur d’e-mail transactionnel pour les invitations ;
- Microsoft Entra/OneDrive si les photos cloud sont activées ;
- audit accessibilité ;
- revue OWASP ASVS/AISVS ;
- politique de confidentialité, registre des traitements et qualification
  RGPD/HDS selon le contexte réel.

## 7. Vérifications de reprise

Commencer par les contrôles les plus petits :

```bash
node --check api-client.js
node --check app.js
node tests/core-smoke.mjs
node tests/api-client-smoke.mjs
node tests/dom-contract-smoke.mjs
node tests/service-worker-smoke.mjs
git diff --check
```

Puis utiliser la CI GitHub pour la suite complète. Avant une modification mobile :

```bash
npm ci
npm run mobile:sync
```

Avant toute intervention de production, vérifier l’état Git, la branche, le SHA,
les contrôles GitHub et les URL publiques. Toute création de ressources payantes,
rotation de secret, suppression de données ou publication Google Play exige une
autorisation explicite.

## 8. Prompt prêt à coller dans Antigravity sur le Mac

Copier le bloc suivant dans une nouvelle conversation après avoir cloné le dépôt :

```text
Tu reprends le projet privé Clair / clair-journal-sante sur mon nouveau Mac.

Ta source de vérité est le dépôt local cloné depuis
https://github.com/eulogep/clair-journal-sante. Ne suppose pas que l’historique de
conversation de mon ancien Windows est disponible.

Avant toute action :
1. Lis intégralement AGENTS.md s’il existe.
2. Lis .token-efficiency/SESSION_STATE.md.
3. Lis docs/MAC_MIGRATION_HANDOFF.md, README.md, docs/known-issues.md et
   docs/deployment-production.md.
4. Exécute git status -sb, git log -5 --oneline --decorate et git remote -v.
5. Vérifie que main est synchronisée avec origin/main et signale tout changement
   local avant de modifier un fichier.
6. Vérifie les URL publiques /, /health et /ready avant une action de production.

Règles de sécurité :
- Ne révèle et ne committe jamais .env, DATABASE_URL, DEEPSEEK_API_KEY,
  TOKEN_SECRET, jetons GitHub/Azure, identifiants de registre ou clés de signature.
- Vérifie uniquement la présence des secrets dans GitHub/Azure, jamais leur valeur.
- N’utilise pas git add -A si le dépôt contient des changements sans rapport.
- Préserve les modifications utilisateur et le dossier local skill/.
- Demande mon autorisation avant une dépense, une suppression de données, une
  rotation de secret, un déploiement public supplémentaire ou une publication store.

État attendu au dernier jalon : version 1.11.1, PWA et API publiques dans Azure
Container Apps, Neon PostgreSQL 18, DeepSeek opérationnel, APK debug disponible.
Le dernier travail terminé est le déploiement public de la PWA avec reverse proxy
vers l’API et la validation réelle d’un lien de partage.

La prochaine priorité recommandée est le test complet sur un véritable Android,
notamment la permission caméra et le scanner, puis le test Safari/Brave sur iPhone.
Inspecte d’abord l’état actuel : si GitHub montre des travaux plus récents, actualise
le plan au lieu de revenir en arrière.

Après chaque jalon significatif, mets à jour
.token-efficiency/SESSION_STATE.md et docs/MAC_MIGRATION_HANDOFF.md avec :
- ce qui vient d’être terminé ;
- les validations réellement passées ;
- ce qui reste à faire ;
- le prochain pas précis ;
- aucun secret.

Commence maintenant par me faire un résumé court de l’état vérifié et du prochain
pas, sans modifier ni déployer quoi que ce soit avant cette vérification.
```

## 9. Règle de continuité

L’historique de chat local est pratique, mais il ne doit plus être la mémoire
principale du projet. Après chaque session importante, committer la mise à jour de
ces deux fichiers avec le code concerné. GitHub devient ainsi le relais fiable entre
Windows, Mac et toute future machine.
