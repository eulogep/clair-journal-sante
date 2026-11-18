// Algorithme « Rythme » : mesures descriptives de la régularité des journées,
// calculées sur l'appareil à partir des heures déclarées dans le journal.
//
// Chaque mesure reprend une définition publiée (voir docs/algorithme-rythme.md) :
//   - SRI, indice de régularité du sommeil : Phillips et al., Sci Rep 2017 ;
//   - IS, stabilité inter-journalière : Van Someren et al., Chronobiol Int 1999 ;
//   - décalage horaire social : Wittmann et al., Chronobiol Int 2006 ;
//   - CPD, déviation de phase composite : Fischer, Vetter et Roenneberg, Sci Rep 2016 ;
//   - durée d'alimentation à 95 % : Gill et Panda, Cell Metab 2015 ;
//   - décalage horaire alimentaire : Zerón-Rugerio et al., Nutrients 2019.
//
// Ce sont des descriptions du rythme, jamais des diagnostics : aucun seuil n'est
// présenté comme « bon » ou « mauvais », et rien n'est envoyé hors de l'appareil.
// Le module est pur (aucun accès au DOM ni au stockage) pour être testable.
(function (root) {
  "use strict";

  const DAY = 1440;

  // Exigences minimales avant d'afficher une valeur, choisies d'après la littérature :
  // Fischer et al. (2021) montrent que IS et l'écart-type ont besoin de plus d'une semaine
  // de données, et Windred et al. (2024) calculent le SRI sur 7 jours d'actigraphie.
  const MIN = {
    sriPairs: 6,          // 6 paires de nuits consécutives = 7 nuits
    isDays: 7,
    jetlagFree: 2,
    jetlagWork: 3,
    cpdDays: 5,
    eatingDays: 7,
    eatingJetlagWeekend: 2,
    eatingJetlagWeekday: 3
  };

  const pad = n => String(n).padStart(2, "0");
  const keyToDate = key => new Date(`${key}T12:00:00`);
  const dateToKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const shiftKey = (key, days) => {
    const d = keyToDate(key);
    d.setDate(d.getDate() + days);
    return dateToKey(d);
  };
  const isFreeDay = key => [0, 6].includes(keyToDate(key).getDay());

  function parseClock(value) {
    if (typeof value !== "string") return null;
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const h = Number(match[1]), m = Number(match[2]);
    return h < 24 && m < 60 ? h * 60 + m : null;
  }

  // Heure d'une entrée en minutes depuis minuit du jour du journal.
  // L'heure déclarée prime ; sinon l'heure de saisie, seulement si la saisie a eu lieu le jour même.
  function entryMinute(entry, dayKey) {
    const declared = parseClock(entry?.values?.observedTime);
    if (declared !== null) return { minute: declared, declared: true };
    const created = new Date(entry?.createdAt);
    if (Number.isNaN(created.getTime()) || dateToKey(created) !== dayKey) return null;
    return { minute: created.getHours() * 60 + created.getMinutes(), declared: false };
  }

  // La nuit d'un jour : l'heure portée par l'entrée de sommeil est lue comme l'heure du réveil.
  // Sans heure déclarée, une saisie faite entre 4 h et 12 h le jour même sert d'estimation.
  function sleepEpisode(day, dayKey) {
    const entry = (day?.entries || []).find(item => item.category === "sleep" && Number(item.values?.hours) > 0);
    if (!entry) return null;
    const hours = Math.min(Number(entry.values.hours), 16);
    const time = entryMinute(entry, dayKey);
    if (!time) return null;
    if (!time.declared && (time.minute < 240 || time.minute > 720)) return null;
    const wake = time.minute;
    return { onset: wake - hours * 60, wake, hours, declared: time.declared };
  }

  // Les repas d'un jour : une saisie qui contient plusieurs aliments compte pour un seul repas.
  function mealMinutes(day, dayKey) {
    const byMeal = new Map();
    for (const entry of day?.entries || []) {
      if (entry.category !== "food") continue;
      const time = entryMinute(entry, dayKey);
      if (!time) continue;
      const id = entry.mealId || entry.id;
      byMeal.set(id, Math.min(byMeal.get(id) ?? Infinity, time.minute));
    }
    return [...byMeal.values()].sort((a, b) => a - b);
  }

  // Statistiques circulaires sur l'horloge de 24 h, pour que 23 h 50 et 0 h 10 soient voisins.
  function circularMean(minutes) {
    let s = 0, c = 0;
    for (const m of minutes) {
      const a = (2 * Math.PI * m) / DAY;
      s += Math.sin(a);
      c += Math.cos(a);
    }
    const angle = Math.atan2(s / minutes.length, c / minutes.length);
    return ((angle * DAY) / (2 * Math.PI) + DAY) % DAY;
  }
  const circularDiff = (a, b) => ((a - b + DAY * 1.5) % DAY) - DAY / 2;
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const quantile = (sorted, q) => {
    const pos = (sorted.length - 1) * q;
    const low = Math.floor(pos), high = Math.ceil(pos);
    return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
  };

  const insufficient = (have, need, unit) => ({ value: null, n: have, need, unit, reason: "insufficient" });

  // Liste ordonnée des jours de la période, de la plus ancienne à la plus récente.
  function periodKeys(endKey, length) {
    const keys = [];
    for (let i = length - 1; i >= 0; i--) keys.push(shiftKey(endKey, -i));
    return keys;
  }

  // Fenêtre midi-midi : la nuit qui se termine le jour D appartient à la fenêtre [D-1 12 h, D 12 h].
  // Hors épisode déclaré, la personne est considérée éveillée.
  function sleepWindow(episode) {
    const states = new Uint8Array(DAY);
    const from = Math.max(episode.onset + 720, 0);
    const to = Math.min(episode.wake + 720, DAY);
    for (let m = from; m < to; m++) states[m] = 1;
    return states;
  }

  // SRI (Phillips 2017) : probabilité que deux instants séparés de 24 h soient dans le même état,
  // minute par minute, puis y = 200 (x − 1/2). 100 = horaires identiques chaque jour, 0 = hasard.
  function sleepRegularityIndex(episodes, keys) {
    let same = 0, total = 0, pairs = 0;
    for (let i = 1; i < keys.length; i++) {
      const a = episodes.get(keys[i - 1]), b = episodes.get(keys[i]);
      if (!a || !b) continue;
      const wa = sleepWindow(a), wb = sleepWindow(b);
      for (let m = 0; m < DAY; m++) if (wa[m] === wb[m]) same++;
      total += DAY;
      pairs++;
    }
    if (pairs < MIN.sriPairs) return insufficient(pairs, MIN.sriPairs, "paires de nuits consécutives");
    return { value: Math.round(200 * (same / total - .5)), n: pairs, unit: "paires de nuits consécutives" };
  }

  // IS (Van Someren 1999) sur l'état veille/sommeil heure par heure :
  // variance du profil moyen sur 24 h rapportée à la variance totale. 1 = motif identique, 0 = bruit.
  function interdailyStability(episodes, keys) {
    const days = keys.map(key => episodes.get(key)).filter(Boolean).map(episode => {
      const minutes = sleepWindow(episode);
      const hours = [];
      for (let h = 0; h < 24; h++) {
        let asleep = 0;
        for (let m = h * 60; m < h * 60 + 60; m++) asleep += minutes[m];
        hours.push(asleep / 60);
      }
      return hours;
    });
    if (days.length < MIN.isDays) return insufficient(days.length, MIN.isDays, "nuits");
    const all = days.flat();
    const n = all.length, p = 24;
    const mean = all.reduce((a, b) => a + b, 0) / n;
    let between = 0;
    for (let h = 0; h < p; h++) {
      const hourMean = days.reduce((a, d) => a + d[h], 0) / days.length;
      between += (hourMean - mean) ** 2;
    }
    const totalVar = all.reduce((a, x) => a + (x - mean) ** 2, 0);
    if (totalVar === 0) return { value: null, n: days.length, unit: "nuits", reason: "constant" };
    return { value: Math.round((n * between) / (p * totalVar) * 100) / 100, n: days.length, unit: "nuits" };
  }

  // Décalage horaire social (Wittmann 2006) : |milieu du sommeil des jours libres − des jours de travail|.
  // Faute de calendrier de travail, les nuits qui finissent un samedi ou un dimanche comptent comme libres.
  function socialJetlag(episodes, keys) {
    const free = [], work = [];
    for (const key of keys) {
      const episode = episodes.get(key);
      if (!episode) continue;
      const mid = (((episode.onset + episode.wake) / 2) % DAY + DAY) % DAY;
      (isFreeDay(key) ? free : work).push(mid);
    }
    if (free.length < MIN.jetlagFree || work.length < MIN.jetlagWork) {
      return { ...insufficient(free.length + work.length, MIN.jetlagFree + MIN.jetlagWork, "nuits"), free: free.length, work: work.length };
    }
    const minutes = Math.abs(circularDiff(circularMean(free), circularMean(work)));
    return { value: Math.round(minutes), n: free.length + work.length, free: free.length, work: work.length, unit: "minutes", midFree: circularMean(free), midWork: circularMean(work) };
  }

  // CPD (Fischer 2016), appliquée à une série d'heures quotidiennes :
  // pour chaque jour, longueur du vecteur (écart à la moyenne circulaire, écart à la veille).
  function compositePhaseDeviation(series) {
    const valid = series.filter(item => item.minute !== null);
    if (valid.length < MIN.cpdDays) return insufficient(valid.length, MIN.cpdDays, "jours");
    const reference = circularMean(valid.map(item => item.minute));
    const lengths = [];
    for (let i = 1; i < series.length; i++) {
      const today = series[i].minute, yesterday = series[i - 1].minute;
      if (today === null || yesterday === null) continue;
      const mistiming = circularDiff(today, reference);
      const irregularity = circularDiff(today, yesterday);
      lengths.push(Math.hypot(mistiming, irregularity));
    }
    if (lengths.length < MIN.cpdDays - 1) return insufficient(valid.length, MIN.cpdDays, "jours consécutifs");
    return { value: Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length), n: lengths.length + 1, unit: "minutes", reference };
  }

  // Durée d'alimentation (Gill et Panda 2015) : intervalle, à partir de 4 h, qui contient 95 %
  // (2,5e–97,5e percentile) de toutes les prises de la période ; complété par la médiane quotidienne.
  function eatingDuration(mealsByDay) {
    const days = [...mealsByDay.values()].filter(meals => meals.length > 0);
    if (days.length < MIN.eatingDays) return insufficient(days.length, MIN.eatingDays, "jours avec repas");
    const fromFour = days.flat().map(m => (m - 240 + DAY) % DAY).sort((a, b) => a - b);
    const start = quantile(fromFour, .025), end = quantile(fromFour, .975);
    const daily = days.filter(meals => meals.length >= 2).map(meals => {
      const shifted = meals.map(m => (m - 240 + DAY) % DAY);
      return Math.max(...shifted) - Math.min(...shifted);
    });
    return {
      value: Math.round(end - start),
      n: days.length,
      unit: "minutes",
      start: (start + 240) % DAY,
      end: (end + 240) % DAY,
      dailyMedian: daily.length ? Math.round(median(daily)) : null,
      events: fromFour.length
    };
  }

  // Décalage horaire alimentaire (Zerón-Rugerio 2019) : |milieu alimentaire du week-end − de la semaine|,
  // avec milieu = premier repas + (dernier repas − premier repas) / 2.
  function eatingJetlag(mealsByDay) {
    const weekend = [], weekday = [];
    for (const [key, meals] of mealsByDay) {
      if (meals.length < 2) continue;
      const mid = meals[0] + (meals.at(-1) - meals[0]) / 2;
      (isFreeDay(key) ? weekend : weekday).push(mid);
    }
    if (weekend.length < MIN.eatingJetlagWeekend || weekday.length < MIN.eatingJetlagWeekday) {
      return { ...insufficient(weekend.length + weekday.length, MIN.eatingJetlagWeekend + MIN.eatingJetlagWeekday, "jours avec au moins deux repas"), weekend: weekend.length, weekday: weekday.length };
    }
    const minutes = Math.abs(circularDiff(circularMean(weekend), circularMean(weekday)));
    return { value: Math.round(minutes), n: weekend.length + weekday.length, weekend: weekend.length, weekday: weekday.length, unit: "minutes" };
  }

  // Point d'entrée : toutes les mesures sur une période qui se termine à endKey (incluse).
  function analyze(store, { endKey, days = 30 } = {}) {
    const end = endKey || dateToKey(new Date());
    const keys = periodKeys(end, days);
    const source = store?.days || {};
    const episodes = new Map();
    const mealsByDay = new Map();
    let declaredNights = 0;
    for (const key of keys) {
      const episode = sleepEpisode(source[key], key);
      if (episode) {
        episodes.set(key, episode);
        if (episode.declared) declaredNights++;
      }
      const meals = mealMinutes(source[key], key);
      if (meals.length) mealsByDay.set(key, meals);
    }
    const midSleepSeries = keys.map(key => {
      const episode = episodes.get(key);
      return { key, minute: episode ? (((episode.onset + episode.wake) / 2) % DAY + DAY) % DAY : null };
    });
    const firstMealSeries = keys.map(key => ({ key, minute: mealsByDay.get(key)?.[0] ?? null }));
    return {
      period: { start: keys[0], end, days },
      coverage: { nights: episodes.size, declaredNights, mealDays: mealsByDay.size },
      sleepRegularity: sleepRegularityIndex(episodes, keys),
      interdailyStability: interdailyStability(episodes, keys),
      socialJetlag: socialJetlag(episodes, keys),
      sleepTimingDeviation: compositePhaseDeviation(midSleepSeries),
      firstMealDeviation: compositePhaseDeviation(firstMealSeries),
      eatingDuration: eatingDuration(mealsByDay),
      eatingJetlag: eatingJetlag(mealsByDay)
    };
  }

  const formatMinutes = minutes => {
    if (minutes === null || minutes === undefined) return "—";
    const total = Math.round(minutes);
    const h = Math.floor(total / 60), m = total % 60;
    return h ? `${h} h${m ? ` ${pad(m)}` : ""}` : `${m} min`;
  };
  const formatClock = minutes => {
    const total = ((Math.round(minutes) % DAY) + DAY) % DAY;
    return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
  };

  root.ClairRythme = { analyze, sleepEpisode, mealMinutes, circularMean, circularDiff, formatMinutes, formatClock, MIN };
})(typeof window !== "undefined" ? window : globalThis);
