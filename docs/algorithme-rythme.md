# Algorithme « Rythme »

Clair enregistre l'heure des moments de la journée. L'algorithme Rythme transforme ces heures en sept mesures publiées en chronobiologie et en chrononutrition. Il décrit la régularité du sommeil et des repas sur les trente derniers jours. Le calcul se fait entièrement sur l'appareil, dans [rythme.js](../rythme.js), sans réseau ni fournisseur d'IA.

Rythme est descriptif. Il n'affiche ni note, ni objectif, ni conseil, et ne présente aucun seuil comme sain ou à risque. Les associations avec la santé rapportées par la littérature sont résumées ici pour situer les choix de conception ; elles ne sont pas montrées dans l'application.

## Pourquoi ces mesures

La régularité est une dimension du sommeil distincte de la durée. Dans l'étude de Phillips et al. (2017), qui a suivi 61 étudiants pendant 30 jours avec un carnet de sommeil, la régularité ne dépend pas de la durée. Chez les participants les moins réguliers, le début de la sécrétion de mélatonine survient environ deux heures et demie plus tard (00:08 contre 21:32). Dans la cohorte UK Biobank, Windred et al. (2024) ont calculé l'indice de régularité de 60 977 personnes à partir d'une semaine d'actigraphie. Une régularité plus élevée y est associée à un risque de mortalité toutes causes plus faible, et elle prédit mieux ce risque que la durée du sommeil. Il s'agit d'une association observationnelle : elle ne prouve pas de lien de cause à effet.

Pour les repas, Gill et Panda (2015) ont relevé l'heure de chaque prise par photo horodatée. La moitié des adultes suivis s'alimentait sur plus de 14 h 45 par jour. Pot et al. (2016) distinguent trois aspects du moment des repas : la régularité, la fréquence et l'heure. Zerón-Rugerio et al. (2019) ont mesuré chez 1 106 adultes de 18 à 25 ans un décalage moyen de 1,3 h entre le milieu des repas du week-end et celui de la semaine.

Fischer, Klerman et Phillips (2021) montrent que ces mesures captent des échelles différentes. Le SRI et la CPD mesurent la variabilité d'un jour au suivant. L'écart-type et l'IS comparent chaque jour au profil moyen. Le décalage social ne voit que l'écart hebdomadaire. Rythme combine donc des mesures de chaque famille, plutôt que de tout résumer en un score unique.

## Données utilisées

| Donnée | Règle |
|---|---|
| Nuit | Entrée de catégorie sommeil avec une durée. L'heure déclarée sur l'entrée est l'heure du réveil. Sans heure déclarée, une saisie faite le jour même entre 4 h et 12 h sert d'estimation ; sinon la nuit est ignorée. L'épisode va de réveil − durée à réveil. |
| Repas | Entrée de catégorie alimentation, à son heure déclarée ou, à défaut, à l'heure de saisie si elle a eu lieu le jour même. Une saisie de plusieurs aliments (même `mealId`) compte pour un seul repas, placé à son heure la plus précoce. Les boissons ne sont pas comptées. |
| Jours libres | Faute de calendrier de travail, les nuits qui finissent un samedi ou un dimanche, et les repas de ces jours, comptent comme jours libres. |
| Période | Les trente jours qui se terminent aujourd'hui. |

Les heures de la journée sont traitées comme des angles sur une horloge de 24 h. Une moyenne circulaire garde ainsi 23 h 50 et 0 h 10 à vingt minutes l'une de l'autre.

## Les sept mesures

### 1. Régularité du sommeil : SRI (Phillips et al., 2017)

Le SRI est la probabilité d'être dans le même état, endormi ou éveillé, à deux instants séparés de 24 h. Elle est calculée minute par minute sur toutes les paires de jours, puis réajustée par y = 200 (x − ½). Une personne qui se couche et se lève chaque jour aux mêmes heures obtient 100. Un état tiré au hasard à chaque minute donne 0.

Mise en œuvre :
- chaque nuit occupe la fenêtre de midi la veille à midi le jour du réveil ;
- deux fenêtres consécutives sont comparées minute par minute, et seules les paires dont les deux nuits sont connues comptent ;
- la valeur est affichée à partir de 6 paires, soit 7 nuits, comme la semaine d'actigraphie de Windred et al.

Les siestes ne sont pas saisies dans Clair, donc le SRI ne porte que sur l'épisode principal.

### 2. Stabilité du motif de sommeil : IS (Van Someren et al., 1999)

L'IS rapporte la variance du profil horaire moyen à la variance totale :

IS = N · Σₕ (x̄ₕ − x̄)² / (p · Σᵢ (xᵢ − x̄)²)

Ici, xᵢ est la part de chaque heure passée endormi, p = 24 et N le nombre total d'heures. La valeur va de 0 (aucun motif) à 1 (motif identique chaque jour). Elle est affichée à partir de 7 nuits : Fischer et al. (2021) montrent que l'IS a besoin de plus d'une semaine pour une estimation non biaisée.

### 3. Écart semaine et week-end du sommeil : décalage horaire social (Wittmann et al., 2006)

Décalage = | milieu moyen du sommeil des jours libres − milieu moyen des jours de travail |.

Il faut au moins 2 nuits libres et 3 nuits de travail. Wittmann utilise le questionnaire MCTQ ; Clair utilise les nuits réellement saisies.

### 4. Variation du milieu de la nuit : CPD (Fischer, Vetter et Roenneberg, 2016)

Pour chaque jour i, CPDᵢ = √(xᵢ² + yᵢ²). Ici, xᵢ est l'écart du milieu de la nuit à la référence et yᵢ l'écart à la veille. Sans chronotype mesuré, les auteurs proposent comme référence la moyenne circulaire de la série ; Clair l'adopte. La valeur affichée est la moyenne des CPDᵢ en minutes, à partir de 5 jours.

### 5. Fenêtre des repas (Gill et Panda, 2015)

C'est l'intervalle, compté à partir de 4 h, qui contient 95 % (du 2,5ᵉ au 97,5ᵉ percentile) de toutes les prises de la période. Il reprend exactement la définition de l'étude. Clair affiche aussi la médiane, sur les jours d'au moins deux repas, de l'écart entre premier et dernier repas. La valeur apparaît à partir de 7 jours avec repas.

### 6. Écart semaine et week-end des repas : décalage horaire alimentaire (Zerón-Rugerio et al., 2019)

- Milieu alimentaire = premier repas + (dernier repas − premier repas) / 2.
- Décalage = | milieu du week-end − milieu de la semaine |.

Il faut au moins 2 jours de week-end et 3 jours de semaine avec deux repas ou plus.

### 7. Variation du premier repas : CPD appliquée aux repas

Fischer et al. indiquent que la méthode s'applique à toute variable recueillie en série temporelle. Clair la calcule sur l'heure du premier repas, avec les mêmes règles qu'au point 4.

## Repères affichés

Seuls des chiffres vérifiés dans le texte intégral des articles sont montrés, présentés comme des observations de population et non comme des cibles :
- durée d'alimentation : médiane de 14 h 45 (Gill et Panda, 2015) ;
- décalage horaire social : 1,7 ± 1,0 h en moyenne dans la cohorte de Zerón-Rugerio et al. (2019) ;
- décalage horaire alimentaire : 1,3 ± 0,9 h dans la même cohorte.

Le seuil de 3,5 h de décalage alimentaire, au-delà duquel cette étude observe un IMC plus élevé, n'est volontairement pas affiché.

## Limites

- Les heures sont déclarées. Elles sont moins précises qu'un actimètre, et une nuit oubliée retire deux paires au SRI.
- L'heure de saisie ne remplace une heure déclarée que dans des cas étroits, signalés dans le décompte « nuits avec une heure de réveil déclarée ».
- Le samedi et le dimanche ne correspondent pas aux jours libres de tout le monde, par exemple pour le travail posté.
- Les cohortes de référence sont jeunes et majoritairement européennes, ou d'origine britannique pour UK Biobank. Leurs chiffres ne se transposent pas tels quels.
- Aucune mesure ne constitue un diagnostic.

## Vérification

[tests/rythme-smoke.mjs](../tests/rythme-smoke.mjs) contrôle des cas dont le résultat est connu à la main :
- des nuits identiques donnent SRI = 100, IS = 1 et un décalage nul ;
- des grasses matinées le week-end (1 h–10 h contre 23 h–7 h) donnent 150 minutes de décalage social ;
- le passage de minuit est géré ;
- des repas décalés le week-end donnent 105 minutes de décalage alimentaire ;
- une saisie de plusieurs aliments compte pour un repas ;
- en dessous des minimums, aucune valeur n'est affichée.

## Sources

Les DOI ont été vérifiés auprès de Crossref. Les définitions ont été relevées dans le texte intégral des articles originaux, sauf pour Van Someren (1999), où la formule de l'IS est la forme standard reprise par les bibliothèques d'analyse d'actimétrie.

1. Phillips A. J. K. et al. Irregular sleep/wake patterns are associated with poorer academic performance and delayed circadian and sleep/wake timing. *Scientific Reports* 7, 3216 (2017). https://doi.org/10.1038/s41598-017-03171-4
2. Windred D. P. et al. Sleep regularity is a stronger predictor of mortality risk than sleep duration: a prospective cohort study. *Sleep* 47 (1), zsad253 (2024). https://doi.org/10.1093/sleep/zsad253
3. Van Someren E. J. W. et al. Bright light therapy: improved sensitivity to its effects on rest-activity rhythms in Alzheimer patients by application of nonparametric methods. *Chronobiology International* 16 (4), 505–518 (1999). https://doi.org/10.3109/07420529908998724
4. Wittmann M., Dinich J., Merrow M., Roenneberg T. Social jetlag: misalignment of biological and social time. *Chronobiology International* 23 (1–2), 497–509 (2006). https://doi.org/10.1080/07420520500545979
5. Fischer D., Vetter C., Roenneberg T. A novel method to visualise and quantify circadian misalignment. *Scientific Reports* 6, 38601 (2016). https://doi.org/10.1038/srep38601
6. Fischer D., Klerman E. B., Phillips A. J. K. Measuring sleep regularity: theoretical properties and practical usage of existing metrics. *Sleep* 44 (10), zsab103 (2021). https://doi.org/10.1093/sleep/zsab103
7. Gill S., Panda S. A smartphone app reveals erratic diurnal eating patterns in humans that can be modulated for health benefits. *Cell Metabolism* 22 (5), 789–798 (2015). https://doi.org/10.1016/j.cmet.2015.09.005
8. Pot G. K., Almoosawi S., Stephen A. M. Meal irregularity and cardiometabolic consequences: results from observational and intervention studies. *Proceedings of the Nutrition Society* 75, 475–486 (2016). https://doi.org/10.1017/S0029665116000239
9. Zerón-Rugerio M. F. et al. Eating jet lag: a marker of the variability in meal timing and its association with body mass index. *Nutrients* 11 (12), 2980 (2019). https://doi.org/10.3390/nu11122980
