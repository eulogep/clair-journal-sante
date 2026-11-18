import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../rythme.js", import.meta.url), "utf8");
const context = { console };
vm.createContext(context);
vm.runInContext(source, context);
const { analyze, circularMean, circularDiff, mealMinutes, sleepEpisode, formatMinutes } = context.ClairRythme;

const pad = n => String(n).padStart(2, "0");
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const END = "2026-11-18"; // un mercredi
const keysBack = count => Array.from({ length: count }, (_, i) => {
  const d = new Date(`${END}T12:00:00`);
  d.setDate(d.getDate() - (count - 1 - i));
  return keyOf(d);
});
const isWeekend = key => [0, 6].includes(new Date(`${key}T12:00:00`).getDay());
let n = 0;
const sleep = (hours, wake) => ({ id: `s${n++}`, category: "sleep", values: { hours, observedTime: wake }, createdAt: "2000-01-01T00:00:00Z" });
const food = (time, mealId) => ({ id: `f${n++}`, mealId, category: "food", values: { observedTime: time }, createdAt: "2000-01-01T00:00:00Z" });
const store = build => ({ days: Object.fromEntries(keysBack(30).map(key => [key, { entries: build(key) }])) });

// Horloge circulaire : 23 h 50 et 0 h 10 sont à 20 minutes.
assert.equal(Math.round(circularMean([1430, 10])) % 1440, 0);
assert.equal(circularDiff(10, 1430), 20);
assert.equal(formatMinutes(150), "2 h 30");
assert.equal(formatMinutes(45), "45 min");

// Sommeil parfaitement régulier : SRI 100, IS 1, aucun décalage, aucune déviation.
const regular = analyze(store(() => [sleep(8, "07:00")]), { endKey: END });
assert.equal(regular.sleepRegularity.value, 100);
assert.equal(regular.interdailyStability.value, 1);
assert.equal(regular.socialJetlag.value, 0);
assert.equal(regular.sleepTimingDeviation.value, 0);
assert.equal(regular.coverage.nights, 30);

// Horaires de sommeil tirés au hasard (réveil entre 4 h et 12 h, durée de 2 à 11 h) :
// SRI et IS nettement plus bas que pour des nuits régulières. Le 0 du SRI correspond à un état
// veille/sommeil aléatoire minute par minute ; des nuits réalistes mais irrégulières restent au-dessus.
let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const chaotic = analyze(store(() => {
  const wakeHour = 4 + Math.floor(random() * 8);
  return [sleep(2 + Math.floor(random() * 10), `${pad(wakeHour)}:${pad(Math.floor(random() * 60))}`)];
}), { endKey: END });
assert.ok(chaotic.sleepRegularity.value < 60, `SRI aléatoire trop élevé : ${chaotic.sleepRegularity.value}`);
assert.ok(chaotic.sleepRegularity.value < regular.sleepRegularity.value);
assert.ok(chaotic.interdailyStability.value < .8);

// Grasse matinée le week-end : 23 h–7 h en semaine, 1 h–10 h le week-end.
// Milieux 3 h et 5 h 30 : décalage horaire social de 150 minutes (Wittmann 2006).
const weekendShift = analyze(store(key => isWeekend(key) ? [sleep(9, "10:00")] : [sleep(8, "07:00")]), { endKey: END });
assert.equal(weekendShift.socialJetlag.value, 150);
assert.ok(weekendShift.sleepRegularity.value < 100 && weekendShift.sleepRegularity.value > 50);

// Le passage de minuit est géré : 22 h–2 h puis 23 h–3 h donnent un milieu de 0 h 30 en moyenne.
const aroundMidnight = analyze(store(key => [sleep(4, isWeekend(key) ? "03:00" : "02:00")]), { endKey: END });
assert.equal(aroundMidnight.socialJetlag.value, 60);

// Repas : 8 h, 12 h 30, 19 h 30 en semaine ; 10 h, 14 h, 21 h le week-end.
// Milieux 13 h 45 et 15 h 30 : décalage horaire alimentaire de 105 minutes (Zerón-Rugerio 2019).
const meals = analyze(store(key => isWeekend(key)
  ? [food("10:00"), food("14:00"), food("21:00")]
  : [food("08:00"), food("12:30"), food("19:30")]), { endKey: END });
assert.equal(meals.eatingJetlag.value, 105);
// Fenêtre à 95 % des prises (Gill et Panda 2015) : entre 8 h et 21 h au plus.
assert.ok(meals.eatingDuration.value <= 13 * 60 && meals.eatingDuration.value >= 11 * 60);
assert.equal(meals.eatingDuration.dailyMedian, 690);
// Premier repas à 8 h ou 10 h : la déviation composite est non nulle mais bornée.
assert.ok(meals.firstMealDeviation.value > 0 && meals.firstMealDeviation.value < 180);

// Une saisie de plusieurs aliments compte pour un seul repas.
assert.deepEqual([...mealMinutes({ entries: [food("12:30", "m1"), food("12:30", "m1"), food("19:00", "m2")] }, END)], [750, 1140]);

// Sans heure déclarée, une saisie de sommeil faite l'après-midi n'est pas lue comme un réveil.
assert.equal(sleepEpisode({ entries: [{ category: "sleep", values: { hours: 7 }, createdAt: `${END}T15:00:00` }] }, END), null);

// Trop peu de données : aucune valeur, et le nombre de jours manquants est indiqué.
const sparse = analyze({ days: { [END]: { entries: [sleep(7, "07:00"), food("08:00")] } } }, { endKey: END });
for (const metric of ["sleepRegularity", "interdailyStability", "socialJetlag", "eatingDuration", "eatingJetlag", "firstMealDeviation"]) {
  assert.equal(sparse[metric].value, null, metric);
  assert.equal(sparse[metric].reason, "insufficient", metric);
}

console.log("Rythme smoke tests passed.");
