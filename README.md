# Clair — Journal santé privé

Prototype PWA local d’un journal santé intelligent.

Version 1.11.0 — Developed by Euloge Junior MABIALA.

Le dépôt contient aussi un backend FastAPI dans `apps/api`, avec comptes locaux de développement, isolation des utilisateurs, audit et idempotence persistante.

## Fonctionnalités

- Saisie naturelle de plusieurs informations dans une phrase
- Extraction structurée optionnelle par DeepSeek ou OpenAI, avec validation serveur et repli local
- Reconnaissance locale d’aliments courants, du sommeil, du poids, de l’eau et de l’activité
- Estimations nutritionnelles explicitement signalées
- Journal quotidien structuré et suppression entrée par entrée
- Corrections naturelles, suppression ciblée et déplacement vers la veille
- Édition directe, clôture et réouverture d’une journée
- Dates naturelles : hier, avant-hier et jours de semaine précédents
- Activités structurées : durée, séries, répétitions, charge, distance et intensité
- Bilan provisoire, tendances prudentes, export/import JSON
- Partage avec autorisations explicites pour le poids, le sommeil et l’activité
- Liens temporaires et révocables limités à des catégories explicites
- Historique des consultations sans stockage de l’adresse IP du lecteur
- Compte, migration volontaire et synchronisation avec reprise en cas de panne
- Rôles serveur `student`, `coach` et `admin`, avec profils spécialisés
- Profil élève ou coach modifiable sans permettre de changer son propre rôle
- Invitations coach temporaires avec jeton haché, acceptation ou refus par l’élève
- Relations coach–élève révocables et permissions par catégorie contrôlées par l’élève
- Rapports quotidiens en brouillon, complétés, relus ou rouverts avec horodatages
- Notifications internes minimales et relecture réservée au coach lié et autorisé
- Dashboard coach mobile avec élèves liés, rapports finalisés et métriques autorisées
- Objectifs partagés, tâches validables par l’élève et progression actualisée
- Commentaires du coach liés aux rapports, modifiables et supprimables
- Photos privées dans le dossier d’application OneDrive, sans URL publique
- Import caméra ou photothèque, compression locale et reprise hors ligne IndexedDB
- Galerie filtrable et comparaison côte à côte sans analyse morphologique
- Lecture coach conditionnée à `can_view_progress_photos`
- Graphiques SVG 7, 30 ou 90 jours calculés à la demande sans table d’agrégats
- Jours manquants explicites, repli local hors ligne et filtrage coach par métrique
- Résumés quotidiens, hebdomadaires ou mensuels contrôlés et générés à la demande
- Reformulation DeepSeek limitée aux agrégats autorisés, avec garde médicale et repli local
- Recherche explicite et code-barres Open Food Facts avec cache serveur
- Scan caméra des codes-barres EAN/UPC sur les navigateurs compatibles
- Produits favoris synchronisés avec portion habituelle
- Répétition explicite d’une entrée alimentaire depuis le journal
- Recettes privées composées de produits, avec calcul total et par portion
- Stockage local et partage uniquement à l’initiative de l’utilisateur
- Consentement explicite au premier démarrage et prévention des doublons
- Avertissement prudent pour les symptômes qui dépassent le cadre du journal

## Lancer le prototype

```bash
python -m http.server 8080
```

Ouvrir ensuite `http://localhost:8080`.

## Backend API

Créer l’environnement et installer les dépendances :

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r apps\api\requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir apps\api --reload
```

API : `http://localhost:8000`  
Documentation : `http://localhost:8000/docs`

Pour PostgreSQL, utiliser `docker compose up --build`.

La base alimentaire requiert un compte connecté. La recherche ne se déclenche qu’avec le bouton « Rechercher » afin de respecter les limites d’Open Food Facts. Configurez un `OPEN_FOOD_FACTS_USER_AGENT` comportant un véritable contact avant tout déploiement.

L’agent distant est utilisé uniquement lorsque le compte et la synchronisation sont activés. Configurez `DEEPSEEK_API_KEY` côté serveur pour utiliser DeepSeek V4 Pro, ou `OPENAI_API_KEY` pour OpenAI ; une clé ne doit jamais être placée dans le frontend. DeepSeek est prioritaire lorsque les deux sont configurés. Sans clé, en cas de panne ou si la réponse ne respecte pas le schéma, l’API revient au parseur déterministe. L’agent ne crée pas directement d’entrée : il produit au plus huit propositions validées, puis le flux existant les enregistre avec son idempotence.

Le résumé contrôlé utilise uniquement DeepSeek, et seulement après un clic explicite.
Le serveur calcule d’abord des observations déterministes depuis les catégories
autorisées. Seuls ces agrégats, les dates et les données manquantes sont transmis :
aucun titre, texte source, note ou symptôme ne quitte l’API. Une réponse contenant
une conclusion médicale, un nombre non fourni ou un format invalide est rejetée au
profit du résumé local. Voir `docs/controlled-ai-summaries.md`.

Les recettes sont synchronisées avec le compte. Leurs valeurs sont recalculées à partir des quantités de chaque ingrédient ; une valeur reste inconnue lorsqu’au moins un ingrédient ne fournit pas le nutriment correspondant.

Les liens sécurisés utilisent un jeton affiché une seule fois et conservé uniquement sous forme hachée côté serveur. Le jeton reste dans le fragment `#share=` du navigateur afin de ne pas apparaître dans les journaux HTTP. Configurez `PUBLIC_WEB_URL` avec l’adresse HTTPS publique du frontend avant un test sur téléphone ou un déploiement.

Les invitations coach suivent le même principe avec le fragment `#invite=`.
Le coach copie le lien affiché une seule fois et le transmet à l’élève. L’envoi
automatique par e-mail sera ajouté lorsqu’un fournisseur de messagerie sera
configuré ; aucune clé de messagerie n’est actuellement requise.

Les photos de progression utilisent Microsoft Graph avec le scope minimal
`Files.ReadWrite.AppFolder`. Les jetons OAuth restent chiffrés côté serveur et
ne sont jamais remis au navigateur. La procédure Entra, les limites et le modèle
d’autorisation sont détaillés dans `docs/onedrive-progress-photos.md`.

Le scan caméra nécessite un contexte sécurisé : HTTPS en déploiement ou `localhost` en développement. L’API native `BarcodeDetector` est utilisée lorsqu’elle existe ; un moteur local ZBar/WebAssembly prend le relais lorsqu’il est compatible. Le scan reste à stabiliser sur Brave iOS ; voir `docs/known-issues.md`. La saisie du code reste toujours disponible.

Pour un essai temporaire sur téléphone, `tools/mobile_test_gateway.py` peut servir le frontend et relayer l’API sur une même origine. Il est destiné uniquement à un tunnel HTTPS éphémère et à des données factices.

## Mise en production

La configuration de production vérifie HTTPS, les hôtes autorisés et le remplacement
du secret de signature avant le démarrage. L’API ajoute des en-têtes défensifs et
limite les appels d’authentification, de partage public et d’agent IA. Suivre
`docs/deployment-production.md` pour les migrations, le reverse proxy et les
sauvegardes vérifiées.

## Limites

- Le repli local est limité à quelques formulations ; la qualité du modèle distant dépend des évaluations et de la configuration
- Le scan caméra n’est pas encore fonctionnel sur Brave iOS
- La synchronisation chiffre le transport, mais pas encore les données applicatives de bout en bout
- Les données Open Food Facts peuvent être incomplètes ou erronées
- Aucun diagnostic ou conseil médical

## À propos

Clair est développé par Euloge Junior MABIALA. La version et cette signature
sont également visibles dans les métadonnées et dans la page « À propos » de
l’application.
