# Identité visuelle de Clair : « Fil »

Clair représente chaque journée comme un tissu. Chaque heure est un rang tissé et chaque entrée du journal devient un fil teint, posé à son heure. Sous l'heure présente, les fils de chaîne restent libres : le reste de la journée est encore ouvert. Au fil du mois, les journées forment une tapisserie. Ce rendu est descriptif : il ne note pas la journée et n'en tire aucune interprétation médicale.

## Logo

Le logo est un C tissé en jaune de gaude sur un fond indigo. Son bout reste libre et se termine par un nœud garance : la journée n'est jamais fermée d'avance. Le [logo SVG](../icon.svg) sert pour la navigation, le favicon et l'icône PWA. Les [ressources Android](../android/app/src/main/res) en dérivent : icône adaptative, icônes carrée et ronde, et écrans de démarrage.

## Couleurs

| Rôle | Valeur | Usage |
|---|---|---|
| Indigo | `#1C2350` | Fond de l'application, texture de toile |
| Toile | `#232B5E` | Cartes, dialogues |
| Lin | `#EFE6D2` | Texte ; fil du temps libre (`#E9DEC6`) |
| Gaude | `#E7B53E` | Actions principales, repas, mot clé des titres |
| Indigo clair | `#4460B8` | Nuit |
| Garance | `#D24A2E` | Mouvement, nœud du logo, actions destructives |
| Cochenille | `#E07AA6` | Pensées et sensations |
| Eau | `#9DB8E6` | Hydratation |
| Noix | `#A0703F` | Mesures, bois du métier |

Chaque catégorie est aussi nommée dans une légende visible : la couleur ne porte jamais seule l'information.

## Typographie

**Anybody** compose les titres en largeur étroite et en graisse forte, ainsi que le texte courant en largeur normale. **Martian Mono** compose les heures, les étiquettes et les mentions. Les fichiers WOFF2 et leurs licences ([Anybody](../assets/fonts/OFL-Anybody.txt), [Martian Mono](../assets/fonts/OFL-Martian-Mono.txt)) sont dans `assets/fonts/`. Ils sont servis depuis la même origine que l'application, conformément à la CSP, et mis en cache par la PWA.

## Motifs et interactions

- Les cartes portent une couture en pointillés à l'intérieur de leur bord.
- **Journal.** Le métier du jour affiche la journée sélectionnée. Un fil ajouté se tisse de gauche à droite, porté par la navette. Toucher un fil ramène à son entrée. Une journée terminée est « nouée » : le tissu se complète et reçoit une frange.
- **Raccourcis.** Les raccourcis de saisie sont des bobines teintes de la couleur du fil qu'ils ajoutent.
- **Tendances.** La tapisserie des trente derniers jours montre une colonne par jour. Un jour sans entrée reste en fils de chaîne. Le bouton « Garder ma tapisserie » crée sur l'appareil une image SVG, qui n'est envoyée nulle part.
- Toutes les animations s'arrêtent si le système demande moins de mouvement.

Le thème vit dans [theme-fil.css](../theme-fil.css), chargé après les autres feuilles de style, et dans [fil-loom.js](../fil-loom.js), qui lit le journal local sans le modifier. `npm run build:web` les copie dans `www/`.
