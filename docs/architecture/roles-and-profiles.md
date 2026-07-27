# Rôles et profils

## Décision

Clair conserve une seule table `users` et le flux d’authentification existant.
Le champ `users.role` accepte uniquement `student`, `coach` ou `admin`.

Toute inscription publique crée un compte `student`. Le schéma d’inscription
refuse les champs supplémentaires : un client qui tente d’envoyer `role` reçoit
une erreur de validation. Il n’existe aucun endpoint permettant à un utilisateur
de modifier son propre rôle.

## Profils spécialisés

`student_profiles` et `coach_profiles` sont liés en un-à-un à `users` avec
suppression en cascade. Les champs sensibles sont bornés et facultatifs.

Le profil élève conserve des informations déclaratives utiles au suivi :
taille, poids cible, niveau, objectifs, préférences alimentaires, allergies,
limitations et fréquence d’entraînement. Elles ne sont ni interprétées ni
présentées comme un diagnostic. Le poids actuel reste une mesure datée du
journal et n’est pas dupliqué dans le profil.

Le profil coach conserve le titre professionnel, la biographie, les spécialités
et le téléphone. La photo de profil est différée jusqu’à la phase de stockage
privé OneDrive afin de ne pas créer un second stockage de fichiers.

## Contrôle d’accès

- `GET /v1/me` renvoie le compte courant et uniquement le profil correspondant.
- `PUT /v1/me/student-profile` exige le rôle `student`.
- `PUT /v1/me/coach-profile` exige le rôle `coach`.
- Un rôle `admin` n’obtient aucun accès implicite aux journaux.
- Les relations coach–élève et leurs permissions seront introduites en phase 3.

## Migration

La révision `0006_roles_profiles` attribue `student` aux comptes existants et
crée un profil élève vide pour chacun. Elle retire aussi des anciens instantanés
d’audit les copies du titre, du texte source et des valeurs de santé, sans
modifier les entrées du journal. Cette minimisation n’est volontairement pas
annulée lors d’un downgrade.

La migration a été vérifiée en montée, descente et remontée sur SQLite et
PostgreSQL 17.
