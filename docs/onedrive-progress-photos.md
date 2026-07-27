# Photos de progression et OneDrive

## Périmètre

La version 1.9 stocke les fichiers dans le **dossier d’application OneDrive**
du compte élève. La base Clair conserve uniquement les métadonnées nécessaires :
propriétaire, catégorie, date, identifiants Graph opaques, dimensions, taille,
empreinte SHA-256, note et état d’envoi.

Clair ne produit aucune analyse de morphologie, de posture ou de santé à partir
des images. La comparaison côte à côte est purement visuelle et déclenchée par
l’utilisateur.

## Configuration Microsoft Entra

1. Créer une application dans Microsoft Entra ID.
2. Ajouter l’URI de redirection exacte :
   `https://api.example.com/v1/cloud/onedrive/callback`.
3. Accorder la permission déléguée `Files.ReadWrite.AppFolder`.
4. Configurer les variables serveur suivantes :

```dotenv
ONEDRIVE_ENABLED=true
TOKEN_ENCRYPTION_KEY=<clé AES-256 encodée en base64url>
MICROSOFT_CLIENT_ID=<identifiant de l’application>
MICROSOFT_CLIENT_SECRET=<secret conservé côté serveur>
MICROSOFT_TENANT_ID=common
MICROSOFT_REDIRECT_URI=https://api.example.com/v1/cloud/onedrive/callback
MICROSOFT_SCOPES=offline_access Files.ReadWrite.AppFolder
```

Une clé de chiffrement peut être générée sans l’écrire dans l’historique du
dépôt :

```powershell
.\.venv\Scripts\python.exe -c "import base64,secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('='))"
```

Le secret Microsoft et la clé de chiffrement ne doivent être placés ni dans le
frontend, ni dans `.env.example`, ni dans Git.

## Flux de sécurité

- Le navigateur authentifié demande une URL de connexion à l’API.
- L’API génère un `state` aléatoire et un couple PKCE S256.
- Seul le SHA-256 du `state` est persisté ; le vérificateur PKCE est chiffré.
- Le callback serveur consomme le `state` une seule fois et échange le code.
- Les jetons d’accès et de renouvellement sont chiffrés avec AES-256-GCM.
- Les jetons ne sont jamais renvoyés au navigateur.
- Le scope `offline_access` permet le renouvellement serveur ; une révocation
  efface les jetons chiffrés et crée une notification générique.

Les fichiers utilisent l’arborescence `Progress/<catégorie>` ou
`Meals/AAAA/MM/JJ` sous `special/approot`. Les lectures coach transitent toujours
par l’API avec un jeton Bearer Clair ; aucune URL OneDrive permanente ou publique
n’est produite.

## Traitement et reprise

Le navigateur redimensionne d’abord l’image à 2048 pixels maximum et la convertit
en JPEG. Le serveur vérifie à nouveau le contenu réel avec Pillow, applique
l’orientation EXIF, reconstruit l’image sans métadonnées, compresse, limite la
taille à 4 Mo et calcule son SHA-256.

Une photo sans réseau est conservée dans une file IndexedDB propre à cet appareil.
L’envoi reprend au retour du réseau. `local_client_id` est unique par élève et le
nom distant repose sur l’identifiant serveur : une reprise ne crée pas de doublon.

États persistés : `pending_upload`, `uploading`, `uploaded`, `failed`, `deleted`.

## Autorisations

- L’élève voit, annote et supprime uniquement ses photos.
- Un coach doit fournir l’élève ciblé, posséder une relation `accepted` et avoir
  `can_view_progress_photos=true`.
- Le poids associé n’est ajouté que si `can_view_weight=true`.
- Une relation révoquée ou une permission retirée bloque la lecture immédiatement.
- Les réponses image portent `Cache-Control: private, no-store`.

## Validation

Les tests automatisés simulent les réponses Microsoft Graph et vérifient le
contrat OAuth/Graph sans utiliser de secret réel. Un appel live nécessite une
application Entra, un compte Microsoft de test et les variables ci-dessus. Il
ne doit pas être présenté comme exécuté tant que ce consentement réel n’a pas eu
lieu.
