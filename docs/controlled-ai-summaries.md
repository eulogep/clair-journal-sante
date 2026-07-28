# Résumés IA contrôlés

## Flux

`POST /v1/ai-summaries` génère un résumé `daily`, `weekly` ou `monthly`. La
requête est volontaire et authentifiée. Aucun résumé n’est créé automatiquement
à l’ouverture d’une page.

1. L’API vérifie le rôle, la cible et la relation coach–élève.
2. Elle réutilise les séries de progression et leurs permissions.
3. Elle produit jusqu’à six observations déterministes et une liste de données
   manquantes.
4. Si DeepSeek est configuré, il peut reformuler uniquement ces observations.
5. La sortie est validée par schéma et par des gardes de sécurité.
6. À la moindre anomalie, la réponse déterministe est retournée.

Les résumés sont éphémères. Il n’existe ni table, ni migration, ni cache de
prompt ou de réponse.

## Données transmises à DeepSeek

Le corps utile contient uniquement :

- la période et ses dates ;
- les noms techniques des métriques autorisées ;
- les observations numériques déjà calculées ;
- la liste des données manquantes.

Ne sont jamais transmis :

- le nom ou l’adresse de l’élève ;
- les titres et textes sources des entrées ;
- les notes libres et symptômes ;
- les intitulés ou descriptions d’objectifs ;
- les commentaires du coach ;
- les photos ou métadonnées OneDrive.

Les clés restent exclusivement côté serveur.

## Permissions coach

Le rôle coach ne suffit pas. Une relation `accepted` et `student_id` sont
obligatoires. Les correspondances de permission sont celles des graphiques :
nutrition, sommeil, hydratation, activité, poids et bien-être sont indépendants.
La fréquence de rapports exige au moins une permission de lecture. Les objectifs
et tâches exigent `can_assign_goals` et restent limités à ceux attribués par le
coach courant.

Pour un coach, seuls les rapports `completed` ou `reviewed` participent au
calcul. Une révocation ou un retrait de permission prend effet dès la requête
suivante.

## Gardes de sécurité

Le prompt interdit le diagnostic, la prescription, les certitudes cliniques,
les risques de maladie et les inférences sur les données manquantes. Il exige la
distinction entre données déclarées et estimées et une orientation vers un
professionnel lorsque le sujet dépasse le coaching.

Après l’appel, l’API :

- valide une fonction structurée stricte ;
- limite le titre, les observations et la note prudente ;
- rejette les formulations médicales interdites ;
- rejette tout nombre absent des observations vérifiées.

Le champ `provider` indique `deepseek` ou `deterministic`. `fallback_reason`
permet l’exploitation sans exposer le prompt, la réponse brute ou un secret.

## Limites

Le résumé est descriptif et dépend de la qualité et de la présence des données.
Il ne remplace aucun professionnel de santé et ne fournit ni diagnostic, ni
prescription, ni objectif automatique. Le mode local de la PWA ne contacte pas
DeepSeek : un compte connecté et l’API sont nécessaires.
