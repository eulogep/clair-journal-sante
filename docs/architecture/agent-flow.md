# Flux de l’agent

```text
Texte utilisateur
  → déterminer la date
  → détecter une commande de correction
  → vérifier l’idempotence
  → si compte + synchronisation : POST /v1/agent/extract
      → DeepSeek V4 Pro prioritaire, puis OpenAI si configuré
      → appel de fonction ou sortie JSON stricte, 8 propositions maximum
      → validation Pydantic et liste fermée de catégories
      → repli déterministe si clé absente, panne, refus ou sortie invalide
  → sinon : extraction locale
  → calculer par code
  → écrire entrée et audit
  → recalculer le bilan
  → confirmer ou signaler l’incertitude
```

## Garde-fous

- Aucun diagnostic
- Le modèle ne dispose d’aucun outil d’écriture et l’extraction ne modifie pas la base
- Les clés DeepSeek/OpenAI restent exclusivement côté serveur
- DeepSeek fonctionne sans raisonnement long pour limiter le coût
- `store: false` est envoyé à la Responses API OpenAI
- Une valeur absente reste inconnue ; aucune quantité ne doit être inventée
- Avertissement ciblé pour les symptômes préoccupants
- Aucune donnée sensible dans un partage sans case explicitement cochée
- Une saisie identique répétée dans les deux minutes ne crée pas de doublon
- Le texte original est conservé
- Les écritures passent ensuite par l’endpoint idempotent existant
