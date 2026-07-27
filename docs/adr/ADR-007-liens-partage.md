# ADR-007 — Liens de partage à jeton haché

## Statut

Accepté — 27 juillet 2026.

## Décision

Un partage appartient à un utilisateur et reste limité par une période, une expiration et une liste fermée de permissions. Le serveur génère un jeton aléatoire à forte entropie, le retourne une seule fois et ne conserve que son condensat SHA-256.

Le lien destiné au lecteur place le jeton dans le fragment `#share=`. Le navigateur transmet ensuite le jeton dans le corps d’une requête POST, ce qui évite sa présence dans les journaux HTTP et les en-têtes de provenance.

La réponse publique exclut toujours l’e-mail, le texte source des entrées et les clés non autorisées. Les consultations réussies sont horodatées sans enregistrer l’adresse IP.

## Conséquences

- Un lien perdu ne peut pas être réaffiché ; il faut en créer un nouveau.
- Une révocation ou une expiration rend le jeton immédiatement inutilisable.
- Une personne qui possède le lien peut le transmettre avant sa révocation.
- L’URL publique du frontend doit être configurée explicitement en production.
