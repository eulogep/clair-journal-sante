# ADR-004 — FastAPI et PostgreSQL pour le backend

Statut : accepté.

FastAPI porte la validation et les opérations métier. PostgreSQL est la base cible pour ses transactions, contraintes et capacités d’exploitation. SQLite en mémoire n’est autorisé que pour les tests automatisés et le démarrage local simplifié.

Les écritures d’entrée combinent création, audit et enregistrement d’idempotence dans une même transaction de session.
