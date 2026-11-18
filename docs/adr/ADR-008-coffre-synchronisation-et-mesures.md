# ADR-008 · Stockage, concurrence et mesures dans Clair 2.0

Décision du 18 novembre 2026.

## Saisie et nutrition

Le brouillon reste en mémoire jusqu’à validation. Les corrections portent sur des entrées structurées. L’analyse distante exige une action explicite pour la phrase en cours. Le journal calcule ses estimations à partir du catalogue local ou de la composition du produit pour 100 g. Le sodium et le calcium sont exprimés en milligrammes. Une recette conserve une valeur inconnue si un ingrédient ne renseigne pas ce nutriment. Le contrat historique des totaux API conserve son champ numérique et ajoute pour chaque champ un état de couverture. Le bilan peut ainsi distinguer zéro mesuré, total partiel et absence de mesure.

## Coffre local

Une page dédiée obtient un verrou Web Locks exclusif. Un journal ouvert dans un autre onglet détient un verrou partagé. Au verrouillage, une phrase secrète d’au moins douze caractères et un sel aléatoire de 16 octets servent à dériver une clé AES-256 avec PBKDF2-HMAC-SHA-256 et 600 000 itérations. AES-GCM protège le journal, les métadonnées de la file photo et chaque fichier avec des vecteurs d’initialisation aléatoires distincts. Les octets des photos et l’enveloppe remplacent la file en une transaction IndexedDB. Les clés Clair en clair sont retirées de localStorage et la session de l’onglet est effacée.

Un marqueur empêche le démarrage du journal pendant les transitions. À la reprise, la présence de l’enveloppe fait autorité. L’ouverture déchiffre et authentifie tous les éléments avant de restaurer les clés du journal puis la file de photos. Le code secret reste en mémoire le temps de l’opération. L’utilisateur doit reverrouiller le coffre après consultation. Un export JSON effectué par l’utilisateur reste lisible. La protection concerne le stockage géré par Clair et ne garantit pas l’effacement des sauvegardes système ou des copies antérieures.

## Réconciliation

Le client garde le dernier horodatage confirmé par le serveur. Le serveur compare cette version dans la requête SQL de modification ou de suppression. Un conflit de modification conserve une copie locale consultable dans Confidentialité et reprend la version distante dans le journal. Une suppression portant sur une version périmée conserve l’entrée distante. Les écritures plus anciennes effectuées par un client qui omet la précondition conservent la sémantique historique de l’API.

Un retrait de la permission de catégorie rend également les retours et réponses de cette entrée inaccessibles au coach. Les autorisations sont vérifiées sur le serveur à la création, à la lecture et à la modification. La migration 0012 conserve les commentaires de rapport existants.

## Graphiques

La courbe s’interrompt à chaque journée sans mesure. La comparaison prend deux fenêtres de même longueur et indique le nombre de jours renseignés. Pour une période impaire, la journée centrale est exclue. Le lissage sert uniquement au dessin entre deux observations consécutives.

Après six semaines complètes ou plus, la bande montre un intervalle non paramétrique pour la médiane des moyennes hebdomadaires, obtenu par les statistiques d’ordre et la loi binomiale. Sa couverture nominale est d’au moins 95 % sous hypothèse de semaines indépendantes issues d’une même distribution. Une évolution régulière ou une dépendance entre semaines limite cette interprétation. La comparaison sommeil–énergie est descriptive. Elle exige une durée de sommeil unique et au moins un score d’énergie par journée, avec au moins trois jours dans chaque groupe.
