# Modèle de données

## `User`

- `id`, `email`, mot de passe haché
- `role` : `student`, `coach` ou `admin`
- une seule table d’utilisateurs et une seule authentification

## `StudentProfile`

- relation un-à-un avec `User`
- identité facultative, date de naissance et taille
- poids cible, niveau et fréquence d’entraînement
- objectifs, préférences alimentaires, allergies et limitations déclarées
- le poids actuel n’est pas dupliqué : il est dérivé des entrées du journal

## `CoachProfile`

- relation un-à-un avec `User`
- identité facultative, titre professionnel, biographie, spécialités et téléphone

## `CoachInvitation`

- coach propriétaire et adresse e-mail invitée normalisée
- prénom et nom facultatifs
- condensat SHA-256 du jeton, jamais le jeton brut
- expiration et dates d’acceptation, de refus ou de révocation

## `CoachStudentRelationship`

- paire unique `coach_id` / `student_id`
- statut fermé : `pending`, `accepted`, `declined` ou `revoked`
- horodatages du cycle de vie
- créée ou réactivée uniquement après acceptation par l’élève

## `CoachStudentPermission`

- relation un-à-un avec `CoachStudentRelationship`
- douze permissions booléennes désactivées par défaut
- mises à jour uniquement par l’élève propriétaire

## `Day`

- `date`, `timezone`, `status` : `draft`, `completed`, `reviewed` ou `reopened`
- `completed_at`, `reviewed_at`, `reviewed_by_id`, `reopened_at`
- `entries[]`
- `createdAt`, `updatedAt`

## `Notification`

- destinataire unique (`recipient_id`)
- type fermé, titre et corps volontairement génériques
- type et identifiant de l’objet lié, sans copie de donnée de santé
- `read_at` facultatif et `created_at`
- unicité par destinataire, type et objet lié pour éviter les doublons

## `Goal`

- coach et élève propriétaires
- titre, description, dates de début et cible
- statut fermé et priorité descriptive
- tâches supprimées en cascade avec l’objectif

## `GoalTask`

- objectif parent, titre et description
- fréquence, valeur cible et unité facultatives
- fenêtre de dates facultative

## `TaskCompletion`

- tâche et élève propriétaire
- date et valeur facultative
- source fermée, avec `manual` pour l’action élève
- une seule validation par tâche, élève et date

## `CoachComment`

- coach, élève et rapport quotidien exacts
- contenu, création, modification et suppression logique
- aucune copie du rapport ou de ses valeurs

## `CloudConnection`

- propriétaire et fournisseur `onedrive`
- jetons d’accès et de renouvellement exclusivement chiffrés
- expiration, scope App Folder et horodatages de connexion/révocation
- identifiants Microsoft et Graph opaques, jamais exposés au client

## `CloudOAuthState`

- propriétaire, fournisseur et SHA-256 du `state`
- vérificateur PKCE chiffré
- expiration courte et consommation unique

## `ProgressPhoto`

- propriétaire, catégorie, date de prise et note facultative
- identifiants OneDrive opaques, nom original nettoyé et MIME réel
- taille, dimensions, SHA-256 et identifiant client idempotent
- état `pending_upload`, `uploading`, `uploaded`, `failed` ou `deleted`
- aucun octet image dans la base Clair

## `Entry`

- `id`
- `category`
- `title`
- `source` : texte original
- `values` : données extraites et calculées
- `estimated`
- `createdAt`, `updatedAt`

## `AuditEvent`

- `id`, `action`, `entryId`, `category`
- instantanés minimaux `before` et `after` : identifiant, catégorie, estimation et confiance
- aucun titre, texte source ou valeur de santé du journal n’est dupliqué
- horodatage de l’action

## `ProductCache`

- `code`, `product_name`, `brands`, `quantity`
- nutriments normalisés pour 100 g
- qualité des données, source et expiration

## `ProductSearchCache`

- requête normalisée
- codes produits
- date de récupération et expiration

## `FavoriteFood`

- propriétaire (`user_id`)
- produit Open Food Facts (`product_code`)
- portion habituelle en grammes
- dates de création et de mise à jour

## `Recipe`

- propriétaire, nom et nombre de portions
- ingrédients ordonnés
- dates de création et de mise à jour

## `RecipeIngredient`

- recette
- produit mis en cache
- quantité en grammes

## Invariants

- Une estimation nutritionnelle possède un niveau de confiance.
- Une correction conserve l’identifiant de l’entrée.
- Les totaux sont recalculés depuis les entrées, jamais stockés comme vérité indépendante.
- Les symptômes, la digestion et les notes sont privés par défaut.
- Un rapport complété ou relu refuse les ajouts et modifications jusqu’à sa réouverture.
- Un rapport ne peut être relu que s’il est complété.
- Une réouverture invalide la relecture précédente sans supprimer son historique de complétion.
- Une notification ne contient ni texte source, ni mesure, ni valeur de santé.
- Une portion de produit est toujours recalculée depuis les valeurs normalisées pour 100 g.
- Un favori appartient à un seul utilisateur et référence un produit mis en cache.
- Une recette appartient à un seul utilisateur.
- Les nutriments d’une recette sont recalculés depuis ses ingrédients ; une donnée manquante n’est pas remplacée par zéro.
- Le rôle d’un compte est contrôlé côté serveur et n’est jamais accepté à l’inscription.
- Un profil spécialisé appartient exactement au même utilisateur que son compte.
- Seul le profil correspondant au rôle courant est exposé par `/v1/me`.
- Une invitation consommée, refusée, expirée ou révoquée ne peut pas être rejouée.
- Une relation révoquée bloque immédiatement toutes les lectures coach.
- Le rôle `coach` seul ne donne jamais accès aux données d’un élève.
- Les graphiques sont des projections calculées et ne créent aucune table d’agrégats.
- Un jour sans mesure reste absent (`null`) au lieu d’être transformé en valeur zéro.
