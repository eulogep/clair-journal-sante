# Déploiement sur Scaleway

Clair se déploie sur **Scaleway Serverless Containers**, dans la région Paris (`fr-par`), avec le workflow [Deploy Scaleway](../.github/workflows/deploy-scaleway.yml). La base reste sur Neon PostgreSQL 18, à Francfort. Le déploiement Azure historique continue de fonctionner tant qu'il n'est pas arrêté.

## Pourquoi Scaleway

- **Opérateur européen :** Scaleway est une société française qui héberge à Paris. Il est donc soumis au droit de l'UE, et non au CLOUD Act américain.
- **Aucune adaptation :** les deux conteneurs existants (Caddy pour la PWA, FastAPI pour l'API) sont utilisés tels quels. Seul l'hôte de l'API devient configurable dans le Caddyfile (`CLAIR_API_HOST`).
- **Gratuit à faible trafic :** la grille publique de Scaleway offre chaque mois 400 000 Go·s, 200 000 vCPU·s et 1 million de requêtes. Les conteneurs descendent à zéro instance sans trafic. Ces seuils sont à revérifier sur la page de tarifs avant d'en dépendre.

## Mise en place, une seule fois

1. Créer un compte Scaleway et un projet, par exemple « clair ».
2. Dans **IAM**, créer une application dédiée au déploiement avec une politique limitée au projet : `ContainersFullAccess` et `ContainerRegistryFullAccess`. Générer une clé d'API pour cette application.
3. Dans Neon, créer une clé d'API (*Account settings › API keys*). Elle sert uniquement à créer la branche de sauvegarde avant chaque migration.
4. Dans GitHub (*Settings › Secrets and variables › Actions*), ajouter ces secrets :

| Secret | Valeur |
|---|---|
| `SCW_ACCESS_KEY` | Clé d'accès de l'application Scaleway |
| `SCW_SECRET_KEY` | Clé secrète de l'application Scaleway |
| `SCW_DEFAULT_PROJECT_ID` | Identifiant du projet Scaleway |
| `SCW_DEFAULT_ORGANIZATION_ID` | Identifiant de l'organisation Scaleway |
| `NEON_API_KEY` | Clé d'API Neon |

`DATABASE_URL`, `TOKEN_SECRET` et `DEEPSEEK_API_KEY` (secrets) ainsi que `NEON_PROJECT_ID` (variable du dépôt, ou secret) existent déjà et sont réutilisés. Garder le même `TOKEN_SECRET` permet aux sessions en cours de rester valides.

5. Recommandé : dans *Settings › Environments › production*, ajouter un relecteur obligatoire. Le workflow attendra alors une approbation avant de toucher la production.
6. Facultatif : la variable de dépôt `SCW_REGISTRY_NAMESPACE` remplace le nom du registre (`clair-journal-sante` par défaut). Ce nom doit être unique dans toute la région Scaleway.

## Déployer

Depuis *Actions › Deploy Scaleway › Run workflow*, sur `main`, écrire `deployer` dans le champ de confirmation.

Le workflow :
1. vérifie la confirmation et la présence des secrets, sans jamais afficher leur valeur ;
2. installe la CLI Scaleway 2.65.2 et vérifie son empreinte SHA-256 ;
3. construit les images API et web, étiquetées avec le SHA du commit, et les pousse dans un registre **privé** ;
4. crée la branche Neon `avant-deploiement-<sha>-<run>`. Si cette étape échoue, rien n'est migré ;
5. applique `alembic upgrade head` en affichant la révision avant et après ;
6. crée au besoin l'espace de conteneurs `clair` et les conteneurs `clair-api` et `clair-web` (de 0 à 1 instance, HTTPS uniquement) ;
7. déploie l'API avec ses variables, les secrets étant passés en variables chiffrées, puis attend `/health` = `ok` et `/ready` = `ready` ;
8. déploie la PWA en la reliant à l'API par `CLAIR_API_HOST`. Il contrôle ensuite que `theme-fil.css`, `fil-loom.js`, `rythme.js`, la police Anybody, l'icône et le service worker répondent 200, que `/ready` passe par le proxy et que l'en-tête CSP est présent ;
9. écrit dans le résumé de l'exécution les adresses, l'étiquette des images et le point de restauration.

## Revenir en arrière

Relancer le workflow avec `image_tag` égal au SHA complet d'un déploiement précédent. Ce mode ne construit rien et ne migre pas. Les migrations de Clair étant additives, une image antérieure fonctionne sur le schéma migré.

Pour annuler une migration elle-même, restaurer la base depuis la branche Neon `avant-deploiement-…` créée par l'exécution concernée, avec la restauration de branche de la console Neon. Ces branches peuvent être supprimées une fois la version validée.

## Limites connues avant la bascule

- **Nouvelle adresse, journaux locaux séparés.** La PWA Scaleway a un domaine différent de celui d'Azure. Le journal local étant stocké par origine dans le navigateur, une personne qui ouvre la nouvelle adresse ne retrouve pas son journal local. Avant de communiquer la nouvelle adresse :
  - utiliser *Confidentialité › Exporter en JSON*, puis *Importer* ;
  - ou synchroniser avec un compte ;
  - ou garder la même origine grâce à un domaine personnalisé, rattaché plus tard au conteneur `clair-web`.
- **Application Android.** L'APK présélectionne l'API Azure. Il faudra changer l'adresse par défaut de `api-client.js` et reconstruire l'APK après la bascule. D'ici là, l'adresse reste modifiable dans la fenêtre de connexion.
- **Limitation de débit.** `TRUSTED_PROXY_IPS` attend des adresses exactes. Derrière l'entrée Scaleway, dont les adresses varient, les utilisateurs partagent le même compteur de tentatives de connexion. C'est acceptable à faible trafic ; une évolution consisterait à accepter des plages CIDR.
- **Démarrage à froid.** Après une période sans trafic, la première requête réveille le conteneur et prend quelques secondes.
- **OneDrive.** Il est désactivé (`ONEDRIVE_ENABLED=false`) faute de secrets Microsoft dans ce déploiement.
