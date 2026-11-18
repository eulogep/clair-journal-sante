# Journal des modifications

## 2.0.0 · 18 novembre 2026

- **Identité et lecture.** Papier crème, bleu nuit et ambre, typographies locales Instrument Serif et Figtree, thème sombre système, chronologie mobile et bilan de journée.
- **Journal.** Aperçu local pendant la frappe, correction de catégorie, de quantité et d’heure, retour visuel et vibration de confirmation sur les appareils compatibles. Une phrase peut alimenter plusieurs entrées.
- **Nutrition.** Duplication d’un repas, recettes locales et catalogue des produits utilisés, sodium et calcium par portion lorsque la fiche les renseigne. Les mesures absentes et les sommes partielles sont signalées.
- **Tendances.** Courbes interrompues aux jours manquants, comparaison de deux fenêtres, bande statistique conditionnelle et observation locale du lien entre sommeil et énergie déclarés.
- **Coaching.** Modèles d’objectifs quotidiens ou hebdomadaires, commentaires liés à une entrée autorisée et réponses de l’élève. La migration 0012 ajoute les références nécessaires.
- **Confidentialité et résilience.** Coffre manuel pour le journal et la file de photos, cache hors ligne limité aux ressources de l’application, pagination du journal et conservation des versions en conflit.
- **Livraison.** Bundle web et APK Android de débogage 2.0.0. [Guide de démonstration](docs/essayer-clair-v2.md).

### Correctifs intégrés depuis 1.11.1

- Correction d’une perte de données : une saisie, correction ou suppression effectuée pendant une synchronisation (API lente ou en démarrage à froid) n’est plus écrasée
- Analyse distante d’une saisie : la date cible est figée à l’envoi et l’état local n’est plus réécrit à partir d’une copie périmée
- Session expirée détectée automatiquement : message explicite, adresse conservée, reprise de la synchronisation après reconnexion
- Changement de mot de passe depuis l’application, avec révocation de toutes les autres sessions (migration additive `0011`)
- Suppression du compte distant soumise au mot de passe ; compatibilité contrôlée avec l’APK 1.11.1 par connexion récente
- CI : test de concurrence de synchronisation, test du service worker, `alembic check` et aller-retour des migrations

## 1.11.1 — 2026-08-16

- Connexion automatique de l’application Android à l’API Clair de production en HTTPS
- Adresse du serveur visible et toujours modifiable depuis l’écran de connexion
- Test automatisé du serveur Azure sélectionné par défaut sur la plateforme native
- Invalidation du cache web et nouvel artefact Android versionné

## 1.11.0 — 2026-07-28

- Résumés descriptifs quotidiens, hebdomadaires et mensuels générés à la demande
- Synthèse coach limitée à la relation acceptée, aux rapports finalisés et aux permissions actuelles
- Construction déterministe avant toute reformulation distante
- Envoi à DeepSeek des seuls agrégats autorisés, sans titre, source, note ni symptôme
- Distinction explicite entre données déclarées, estimées et manquantes
- Schéma de sortie strict, détection des formulations médicales et contrôle des nombres
- Repli local automatique sans clé, sur panne, refus, format invalide ou garde de sécurité
- Limitation de débit commune aux fonctions IA et absence de nouvelle migration
- Interface responsive dans Tendances avec génération sur clic et fournisseur visible

## 1.10.0 — 2026-07-27

- Séries de progression calculées depuis les données existantes, sans duplication
- Périodes fixes de 7, 30 ou 90 jours et dates affichées explicitement
- Poids, nutrition, hydratation, sommeil, activité, énergie, rapports, objectifs et tâches
- Valeurs absentes conservées comme jours manquants plutôt que remplacées par zéro
- Rapports brouillons et rouverts exclus des graphiques coach
- Filtrage indépendant de chaque métrique selon les permissions de l’élève
- Objectifs et tâches coach limités aux éléments attribués par ce coach
- Graphiques SVG accessibles et responsive, sans bibliothèque supplémentaire
- Repli sur les données locales de l’élève lorsque l’API est hors ligne

## 1.9.0 — 2026-07-27

- OAuth Microsoft serveur avec `state` anti-CSRF, PKCE S256 et scope App Folder
- Chiffrement AES-256-GCM des jetons d’accès et de renouvellement OneDrive
- Photos JPEG, PNG ou WebP revérifiées, orientées, redimensionnées et sans EXIF
- Upload idempotent, reprise après panne et file locale IndexedDB
- Galerie privée filtrable avec note, suppression et comparaison de deux photos
- Accès coach limité à la relation acceptée et à `can_view_progress_photos`
- Poids associé masqué indépendamment sans `can_view_weight`
- Aucun jeton, identifiant Graph ou lien public exposé au navigateur
- Migration réversible `0010_onedrive_photos`

## 1.8.0 — 2026-07-27

- Objectifs coach–élève avec statuts, priorité et progression descriptive
- Tâches ponctuelles ou récurrentes avec valeur cible facultative
- Validation manuelle élève idempotente par tâche et par date
- Commentaires liés aux rapports finalisés, modifiables et supprimables par leur coach
- Notifications génériques pour attribution, validation et commentaire
- Vérification immédiate de `can_assign_goals`, `can_comment`, relation et propriétaire
- Interface responsive commune aux deux rôles et retours du coach dans le journal
- Migration réversible `0009_goals_tasks_comments`

## 1.7.0 — 2026-07-27

- Dashboard coach distinct et responsive, sans remplacement du journal personnel
- Liste des relations acceptées et fiches synthétiques par élève
- Rapports récents limités aux états `completed` et `reviewed`
- Régularité sur sept jours, activité récente, sommeil moyen et dernier poids
- Filtrage indépendant de chaque métrique par permission élève
- Compteurs d’invitations, rapports à consulter et notifications non lues
- Blocage de la lecture coach du contenu d’un rapport encore modifiable
- Tests de rôle, relation, révocation et absence de fuite par agrégat

## 1.6.0 — 2026-07-27

- Cycle de vie des rapports : `draft`, `completed`, `reviewed` et `reopened`
- Complétion et réouverture explicites, transactionnelles et idempotentes
- Relecture coach limitée à une relation acceptée avec permission de lecture
- Horodatages de complétion, relecture et réouverture, avec identité du relecteur
- Notifications internes minimales sans contenu de santé et marquage comme lu
- Interface de notifications et consultation sécurisée d’un rapport côté coach
- Migration `0008` avec conversion réversible des anciens statuts `open` et `closed`

## 1.5.0 — 2026-07-27

- Invitations coach avec jeton aléatoire affiché une fois et conservé sous forme hachée
- Expiration, résolution authentifiée, refus, révocation et prévention du rejeu
- Relation coach–élève créée atomiquement après acceptation par l’adresse invitée
- Douze permissions persistantes contrôlées uniquement par l’élève
- Lecture coach filtrée par relation acceptée et catégories autorisées
- Interface de création d’invitation et de gestion des relations
- Migration `0007` et tests d’isolation, de permission et de révocation immédiate

## 1.4.0 — 2026-07-27

- Rôles serveur `student`, `coach` et `admin` sur la table utilisateur existante
- Profils spécialisés élève et coach, validés et isolés par compte
- Migration des comptes existants vers le rôle élève avec profil associé
- Route `/v1/me` et mises à jour de profil autorisées selon le rôle
- Écran de profil, page À propos et signature de l’application
- Cache PWA limité aux ressources statiques, sans interception des réponses API authentifiées
- Tests de migration SQLite et PostgreSQL 17

## 1.3.0 — 2026-07-27

- Validation stricte de la configuration HTTPS en production
- En-têtes HTTP défensifs et validation de l’hôte
- Limitation anti-abus sur authentification, partage public et agent IA
- Sonde `/ready` pour la base de données
- Sauvegarde et restauration SQLite vérifiées
- Guide de déploiement et modèle d’environnement de production

## 1.2.0 — 2026-07-27

- Liens de partage à expiration configurable
- Jetons affichés une fois, hachés en base et placés dans un fragment d’URL
- Permissions explicites pour chaque catégorie sensible
- Vue publique nettoyée sans texte source ni identité du propriétaire
- Révocation immédiate et historique d’accès sans adresse IP
- Migration Alembic et tests d’isolation, expiration et fuite de données

## 1.1.0 — 2026-07-27

- Fournisseur DeepSeek V4 Pro compatible avec un crédit DeepSeek existant
- Appel de fonction forcé, schéma strict et validation Pydantic
- Raisonnement long désactivé pour réduire la consommation du crédit
- URL DeepSeek configurable pour les passerelles compatibles
- Priorité DeepSeek, puis OpenAI, puis repli déterministe

## 1.0.0 — 2026-07-26

- Endpoint authentifié d’extraction structurée du journal
- Responses API OpenAI configurable avec `gpt-5.6`, schéma JSON strict et `store: false`
- Huit propositions maximum, catégories fermées et validation Pydantic
- Repli déterministe automatique sans clé, sur panne, refus ou sortie invalide
- Connexion à la saisie PWA uniquement après activation volontaire de la synchronisation
- Tests d’authentification, de confidentialité, de sécurité et de non-hallucination

## 0.9.0 — 2026-07-26

- Recettes privées et isolées par compte
- Composition à partir de produits Open Food Facts et quantités en grammes
- Calcul déterministe de la recette entière, par portion et de la quantité consommée
- Création, consultation, ajout au journal et suppression depuis l’interface
- Migration Alembic et tests CRUD, calculs et isolation

## 0.8.0 — 2026-07-26

- Produits favoris isolés et synchronisés par compte
- Portion habituelle réutilisée lors de la sélection d’un favori
- Ajout, mise à jour et retrait d’un favori depuis la fenêtre produit
- Répétition explicite d’une entrée alimentaire existante
- Migration Alembic et tests d’isolation des favoris

## 0.7.0 — 2026-07-26

- Validation réelle de la lecture Open Food Facts avec le client du projet
- Scan caméra des codes-barres EAN et UPC sur les navigateurs compatibles
- Repli ZBar/WebAssembly local pour iPhone et les navigateurs sans BarcodeDetector
- Capture photo native expérimentale ; Brave iOS reste documenté comme limitation connue
- Caméra ouverte uniquement sur action explicite et arrêtée après lecture ou fermeture
- Saisie manuelle conservée comme solution de repli
- Test autonome du cycle caméra et de la libération du flux vidéo

## 0.6.0 — 2026-07-26

- Lecture de produits Open Food Facts par code-barres
- Recherche plein texte explicite avec cache d’une heure
- Cache produit avec repli sur données périmées lors d’une panne
- Calcul déterministe des portions
- Sélecteur produit dans l’interface
- Migration Alembic du cache et tests de l’intégration externe

## 0.5.0 — 2026-07-26

- Écrans d’inscription et de connexion
- Migration locale vers l’API uniquement après activation explicite
- Synchronisation bidirectionnelle des journées et entrées
- File locale de suppressions et reprise après indisponibilité
- Suppression séparée des données locales et du compte distant
- Test autonome du client API

## 0.4.0 — 2026-07-26

- Backend FastAPI et configuration PostgreSQL
- Comptes locaux, consentement et jetons signés
- Isolation stricte des journées et entrées par utilisateur
- Idempotence persistante et audit transactionnel
- Migration Alembic initiale
- Docker Compose, tests API et workflow CI

## 0.3.0 — 2026-07-26

- Édition directe des entrées
- Clôture et réouverture des journées
- Dates naturelles étendues et commande « nouveau jour »
- Activités, digestion et bien-être davantage structurés
- Confirmation demandée pour les corrections ambiguës
- Aliments non quantifiés conservés sans estimation inventée
- Validation renforcée par des tests de régression

## 0.2.0 — 2026-07-26

- Nouvelle interface Clair responsive
- Saisie naturelle locale et calculs nutritionnels déterministes
- Corrections, suppressions, audit et déplacement vers la veille
- Consentement initial et prévention des doublons
- Partage à permissions explicites
- Avertissements non diagnostiques pour symptômes préoccupants
- Tests du cœur, manifeste PWA et documentation d’architecture

## 0.1.0

- Prototype initial à formulaire et stockage local
