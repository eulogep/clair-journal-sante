# Modèle de données

## `Day`

- `date`, `timezone`, `status`
- `entries[]`
- `createdAt`, `updatedAt`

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
- `before`, `after`, `at`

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
- Une journée clôturée refuse les ajouts et modifications jusqu’à sa réouverture.
- Une portion de produit est toujours recalculée depuis les valeurs normalisées pour 100 g.
- Un favori appartient à un seul utilisateur et référence un produit mis en cache.
- Une recette appartient à un seul utilisateur.
- Les nutriments d’une recette sont recalculés depuis ses ingrédients ; une donnée manquante n’est pas remplacée par zéro.
