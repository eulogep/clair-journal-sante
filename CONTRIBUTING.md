# Contribuer

1. Préserver la confidentialité par défaut.
2. Ne jamais ajouter de secret ou de donnée de santé réelle aux tests.
3. Marquer toute valeur nutritionnelle calculée comme estimation.
4. Ajouter un test pour chaque correction du parseur.
5. Exécuter :

```bash
node --check app.js
node --check service-worker.js
node tests/core-smoke.mjs
```

Toute fonctionnalité médicale, de partage ou de stockage distant nécessite une décision d’architecture et une revue de sécurité.
