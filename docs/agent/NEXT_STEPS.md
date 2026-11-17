# Prochaines actions

## Pour l'humain (autorisation requise)

1. **Relire la branche** `agent/autonomous-hardening` (9 commits locaux, non poussés).
   Pour la publier en PR sans toucher `main` :
   `git push -u origin agent/autonomous-hardening`, puis ouvrir une PR vers `main`.
   La CI s'exécutera sur la PR ; elle inclut des étapes ajoutées ici qui n'ont jamais
   tourné sur GitHub.
2. **Déploiement, dans cet ordre strict** (après fusion) :
   1. créer un point de restauration Neon (branche ou instantané) ;
   2. `alembic current` contre la production (attendu : `0010_onedrive_photos`) ;
   3. `alembic upgrade head` (ajoute seulement la colonne nullable
      `users.credentials_changed_at`) ;
   4. déployer l'image API, puis l'image web ;
   5. vérifier `/ready` = `{"status":"ready"}` et le parcours connexion/synchronisation.
3. Reconstruire l'APK après fusion : le changement de mot de passe et la nouvelle
   suppression de compte font partie des ressources web embarquées.

## Pour la prochaine session agent

1. Relire les documents de `docs/agent/`, puis `git log --oneline origin/main..HEAD`.
2. Si la branche a été fusionnée, repartir de `origin/main` à jour.
3. Prendre le backlog P1.1 (conflits multi-appareils) ou P1.2 (pagination de
   l'historique) ; les deux touchent `syncAll`, dont les tests de concurrence couvrent
   désormais les régressions.
4. Environnement : venv Python 3.12 (3.13 cassé sur ce Mac), installer
   `requirements-dev.txt`. Pour un test E2E, lancer l'API avec `DEEPSEEK_API_KEY=` et
   `OPENAI_API_KEY=` vides, afin que le `.env` local n'envoie rien à un fournisseur.
