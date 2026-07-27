# ADR-006 — Open Food Facts comme source alimentaire externe

Statut : accepté avec revue juridique avant production.

La lecture par code-barres utilise l’API produit actuelle. La recherche plein texte utilise temporairement l’ancien endpoint uniquement après une action explicite, jamais pendant la frappe. Un cache serveur limite les appels et permet un repli partiel.

Les réponses sont réduites aux champs nécessaires. Chaque appel utilise un `User-Agent` configurable. Les produits absents et les données incomplètes ne sont jamais transformés en valeurs certaines.

La base Open Food Facts est sous licence ODbL avec attribution et partage à l’identique. Le cache et toute base dérivée devront respecter ces obligations. Les images ne sont pas chargées dans l’interface actuelle.
