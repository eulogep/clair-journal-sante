# Essayer Clair 2.0

Le journal fonctionne sans compte. Sur ce Mac, ouvrir [Clair en local](http://127.0.0.1:4173/). Pour lancer un autre aperçu depuis la racine du dépôt, utiliser les commandes suivantes.

```sh
npm run build:web
python3 -m http.server 4173 --bind 127.0.0.1 --directory www
```

| Parcours | À essayer |
| --- | --- |
| Journal | Saisir « J’ai dormi 8 h. J’ai mangé 150 g de riz. » Ouvrir la ligne du riz, passer à 175 g, indiquer 12 h 45, puis ajouter. La chronologie et le bilan reprennent la correction. |
| Repas fréquents | Ouvrir **Repas récents** pour reprendre un groupe d’aliments. Dans **Recettes**, préparer une recette avec les références locales, choisir le nombre de portions puis l’ajouter au journal. |
| Tendances | Changer de période puis cocher **Comparer deux périodes**. Les jours renseignés sont comptés dans chaque moitié. Dans le journal, ouvrir **Sommeil et énergie** pour voir les deux groupes sur les trente derniers jours. |
| Mode nuit | Activer le thème sombre du système ou du navigateur. L’application suit ce réglage. |
| Coffre | Dans **Confidentialité**, ouvrir le coffre, fermer les autres onglets Clair et choisir une phrase secrète. Rouvrir le journal depuis la même adresse. Utiliser des données fictives pour ce premier essai. La phrase secrète est indispensable à la récupération. |
| Coaching | Sur l’API locale migrée, accepter une invitation avec les seules catégories souhaitées et la permission Commentaires. Finaliser le rapport. Le coach peut rattacher son retour à l’une des entrées visibles. L’élève peut répondre. |
| Import et export | Le JSON exporté est lisible. Il inclut le journal, les recettes de l’appareil et les copies de conflit. Conserver l’export dans un emplacement privé. |

## Android

Le fichier de test local se trouve dans `android/app/build/outputs/apk/debug/app-debug.apk`. Pour le reconstruire sur ce Mac avec le JDK 21 installé pour Clair, lancer depuis la racine du dépôt.

```sh
JAVA_HOME="$HOME/Library/Java/JavaVirtualMachines/clair-temurin-21.0.13.jdk/Contents/Home" \
ANDROID_HOME="$HOME/Library/Android/sdk" npm run android:debug
npm run audit:rea -- --apk android/app/build/outputs/apk/debug/app-debug.apk
```

Les tests navigateur utilisent une base SQLite temporaire et des données fictives. Le scénario produit utilise un serveur Open Food Facts simulé. Le scénario coffre vérifie le refus en présence d’un autre onglet, l’absence du journal en clair, le refus du mauvais code et la restitution du journal et des octets de la photo.

Les rendus sont consultables au format [bureau](apercus/journal-bureau.png), [mobile](apercus/saisie-mobile.png), [nuit](apercus/journal-nuit.png) et [tendances](apercus/tendances.png).

## Vérifications du 18 novembre 2026

| Contrôle exécuté | Résultat |
| --- | --- |
| `npm run check` | Lint HTML/JS, suites smoke et contrôles de synchronisation réussis. |
| `pytest` | 58 tests réussis sur SQLite, deux avertissements de dépréciation des dépendances de test. |
| Ruff, Bandit et mypy | Réussis avec la configuration du dépôt. Mypy a contrôlé 27 fichiers. |
| `node tests/e2e/run-e2e.mjs --strict-a11y` | 105 scénarios réussis, aucun échec ni scénario ignoré. |
| Thème nuit mobile | Axe sur Journal, Tendances, Confidentialité et Coffre dans Chromium à 390 × 844. Aucune violation des règles WCAG 2 A/AA et 2.1 AA sélectionnées. |
| Migration Alembic 0012 | Montée, retour à 0011 et deuxième montée réussis sur une base SQLite temporaire. |
| Capacitor et Android | Compilation Gradle réussie en variante debug. Le nom de version est 2.0.0, le code de version 20000. |
| Signature APK | `apksigner verify --verbose` a vérifié la signature v2. |
| Audit REA 6.9.0 | Quatre étapes réussies. Zéro exposition détectée sur les contrôles évalués du bundle. L’analyse JavaScript inventorie 97 observations avec zéro erreur de parsing et zéro contradiction d’intégrité. Le contrôle d’exposition classe six points comme inconnus et trois comme non évalués. [Rapport des quatre étapes](apercus/audit-rea-v2.json). |

Empreinte SHA-256 de l’APK livré : `02db0e593cf35e3bb8d034f9bcf8c03ca9dc23fc0323d91f52295ff9ffd976c2`.

L’exécution sur un téléphone physique et le cycle de migration sur PostgreSQL 18 restent à vérifier. Les résultats d’accessibilité portent sur les parcours et règles automatisés indiqués.
