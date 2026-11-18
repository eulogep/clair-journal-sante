# Limitations connues

## Couverture de la version 2.0

Le coffre se verrouille manuellement et nécessite Web Crypto, IndexedDB et Web Locks sur une origine sécurisée ou localhost. Le contrôle des permissions coach s’applique lors de chaque requête. Une copie déjà lue, exportée ou capturée par son destinataire reste hors du contrôle du serveur. Le limiteur de débit libère les clés inactives et reste propre à chaque processus API. Un déploiement multi-instance exige une limitation commune au niveau du frontal ou d’un magasin partagé.

La compilation Android et la vérification de signature portent sur l’APK de débogage. Les contrôles de la caméra d’un téléphone, de la vibration physique et de Brave sur iPhone demandent un appareil réel.

## Invitations par e-mail

Les invitations coach sont sécurisées et copiables depuis l’interface, mais
aucun fournisseur d’envoi d’e-mail transactionnel n’est encore configuré.

## Brave sur iPhone — scan de codes-barres

Statut au 26 juillet 2026 : reporté.

Le compte, la recherche Open Food Facts et la sélection manuelle d’un produit ont
été validés sur Brave iOS. Le navigateur n’a toutefois pas exposé le flux vidéo
direct et le parcours de capture photo expérimental n’a pas encore abouti sur
l’appareil testé.

Solution disponible :

- saisir le nom, la marque ou le numéro du code-barres ;
- choisir le produit dans les résultats ;
- confirmer la portion.

À reprendre avec un diagnostic affichant séparément les capacités
`getUserMedia`, capture de fichier, WebAssembly et décodage d’image sur
l’appareil réel.
