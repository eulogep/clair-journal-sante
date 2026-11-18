// Thème « Fil » : tisse la journée sélectionnée et le mois à partir des entrées locales.
// Lecture seule : ce module ne modifie jamais le journal et n'envoie rien au réseau.
// Les styles passent par le CSSOM (element.style), compatible avec la CSP style-src 'self'.
(() => {
  const journal = window.ClairJournal;
  if (!journal) return;

  const KIND = {
    sleep: "sleep", food: "food", activity: "activity", hydration: "water",
    weight: "measure", wellbeing: "thought", note: "thought", digestion: "thought", symptom: "thought"
  };
  const NAMES = {
    sleep: "Nuit", food: "Repas", activity: "Mouvement",
    thought: "Pensées, sensations", water: "Eau", measure: "Mesures"
  };
  // Teintures en clair et en ombre, reprises dans l'image téléchargeable.
  const DYES = {
    free: ["#e9dec6", "#cdbe9e"], sleep: ["#4460b8", "#2c4185"], food: ["#e7b53e", "#b98a22"],
    activity: ["#d24a2e", "#a2341d"], thought: ["#e07aa6", "#b5577f"], water: ["#9db8e6", "#7193c9"],
    measure: ["#a0703f", "#74502b"]
  };
  const ORDER = ["sleep", "food", "activity", "thought", "water", "measure"];
  const DAY_HEIGHT = 312;
  const TAPESTRY_DAYS = 30;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const isoDate = value => {
    const d = new Date(value);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const clock = hours => {
    const minutes = Math.round(hours * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  };
  const nowHours = () => {
    const d = new Date();
    return d.getHours() + d.getMinutes() / 60;
  };
  const plural = (count, word) => `${count} ${word}${count > 1 ? "s" : ""}`;

  function hourOf(entry) {
    const observed = entry.values?.observedTime;
    if (typeof observed === "string" && /^\d{2}:\d{2}$/.test(observed)) {
      const [h, m] = observed.split(":").map(Number);
      if (h < 24 && m < 60) return h + m / 60;
    }
    const created = new Date(entry.createdAt);
    return Number.isNaN(created.getTime()) ? null : created.getHours() + created.getMinutes() / 60;
  }

  // Une entrée devient un fil : la nuit ouvre le tissu depuis minuit,
  // les autres moments se tissent à leur heure, sur une durée qui dépend de leur nature.
  function threads(entries) {
    const list = [];
    for (const entry of entries || []) {
      const kind = KIND[entry.category] || "thought";
      const values = entry.values || {};
      const base = { id: entry.id, kind, title: String(entry.title || NAMES[kind]) };
      if (kind === "sleep") {
        const hours = Math.min(Number(values.hours) || 0, 14);
        // Avec une heure de réveil déclarée, la nuit se tisse à sa vraie place ;
        // sinon elle ouvre le tissu depuis minuit.
        const observed = typeof values.observedTime === "string" && /^\d{2}:\d{2}$/.test(values.observedTime) ? hourOf(entry) : null;
        if (observed !== null && hours > 0 && observed <= 14) list.push({ ...base, a: Math.max(0, observed - hours), b: observed });
        else list.push({ ...base, a: 0, b: hours > 0 ? hours : 1 });
        continue;
      }
      const start = hourOf(entry);
      if (start === null) continue;
      const length = kind === "activity"
        ? Math.max(.25, Math.min((Number(values.minutes) || 30) / 60, 4))
        : kind === "food" ? .5 : .25;
      list.push({ ...base, a: start, b: Math.min(24, start + length) });
    }
    return list.sort((x, y) => x.a - y.a);
  }

  // Jusqu'où la journée est tissée : entièrement pour un jour passé ou noué,
  // jusqu'à maintenant aujourd'hui, pas du tout pour un jour à venir.
  // Un fil commencé maintenant est déjà sur le métier : la navette va jusqu'à sa fin.
  function fellFor(dateKey, knotted = false, list = []) {
    const today = isoDate(Date.now());
    if (dateKey > today) return 0;
    if (dateKey < today || knotted) return 24;
    const now = nowHours();
    let fell = now;
    for (const thread of list) if (thread.a <= now + 1 / 60) fell = Math.max(fell, thread.b);
    return Math.min(24, fell);
  }

  function weave(container, list, fell, height, { fresh = new Map(), interactive = false } = {}) {
    const scale = height / 24;
    const parts = [];
    if (fell > 0) {
      const base = element("div", "fil-weave");
      base.dataset.fil = "free";
      base.style.top = "0px";
      base.style.height = `${fell * scale}px`;
      parts.push(base);
    }
    for (const thread of list) {
      if (thread.a >= fell) continue;
      const band = element("div", "fil-weave");
      band.dataset.fil = thread.kind;
      band.style.top = `${thread.a * scale}px`;
      band.style.height = `${Math.max(3, (Math.min(thread.b, fell) - thread.a) * scale)}px`;
      if (interactive && thread.id) {
        band.dataset.id = thread.id;
        band.title = `${thread.kind === "sleep" ? "Nuit" : clock(thread.a)} · ${thread.title}`;
      }
      // Un rendu répété reprend l'animation là où elle en était, sans la relancer.
      if (fresh.has(thread.id)) {
        band.classList.add("fil-new");
        band.style.animationDelay = `-${fresh.get(thread.id)}ms`;
      }
      parts.push(band);
    }
    if (fell < 24) {
      const warp = element("div", "fil-warp");
      warp.style.top = `${fell * scale}px`;
      warp.style.height = `${(24 - fell) * scale}px`;
      parts.push(warp);
    }
    container.replaceChildren(...parts);
  }

  function counts(list) {
    const result = {};
    for (const thread of list) result[thread.kind] = (result[thread.kind] || 0) + 1;
    return result;
  }

  function legend(root, tally) {
    const items = ORDER.filter(kind => tally[kind]).map(kind => {
      const item = element("li");
      const swatch = element("i", "fil-weave");
      swatch.dataset.fil = kind;
      swatch.setAttribute("aria-hidden", "true");
      item.append(swatch, document.createTextNode(NAMES[kind]), element("b", "", String(tally[kind])));
      return item;
    });
    root.replaceChildren(...items);
  }

  // Un clic sur un fil ramène à son entrée ; le timeline reste la voie d'accès au clavier.
  function revealEntry(entryId) {
    const day = journal.get().days[journal.date()] || { entries: [] };
    const index = [...day.entries].reverse().findIndex(entry => entry.id === entryId);
    const item = document.querySelectorAll("#timeline .timeline-item")[index];
    if (!item) return;
    item.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "center" });
    item.classList.remove("fil-flash");
    void item.offsetWidth;
    item.classList.add("fil-flash");
    setTimeout(() => item.classList.remove("fil-flash"), 1600);
  }

  // Le métier du jour, dans la colonne du bilan.
  let card;
  // Pour chaque fil du jour affiché : l'instant où il est apparu (0 = déjà là à l'ouverture).
  let seen = { key: null, at: new Map() };
  const WEAVE_MS = 1500;
  function buildCard() {
    const aside = document.querySelector(".journal-aside");
    if (!aside) return null;
    const section = element("section", "fil-card");
    section.setAttribute("aria-labelledby", "filTitle");
    const title = element("h2");
    title.id = "filTitle";
    const verb = element("em", "", "se tisse.");
    title.append("Ta journée ", verb);
    const body = element("div", "fil-body");
    const loom = element("div", "fil-loom");
    loom.setAttribute("role", "img");
    const hours = element("div", "fil-hours");
    hours.setAttribute("aria-hidden", "true");
    for (const h of [0, 6, 12, 18, 24]) {
      const label = element("span", "", `${h} h`);
      label.dataset.hour = String(h);
      label.style.top = `${(h / 24) * DAY_HEIGHT}px`;
      hours.append(label);
    }
    const cloth = element("div", "fil-cloth");
    cloth.addEventListener("click", event => {
      const band = event.target.closest("[data-id]");
      if (band) revealEntry(band.dataset.id);
    });
    const shuttle = element("div", "fil-shuttle");
    shuttle.setAttribute("aria-hidden", "true");
    const now = element("span", "fil-now");
    now.setAttribute("aria-hidden", "true");
    const fringe = element("div", "fil-fringe");
    fringe.setAttribute("aria-hidden", "true");
    loom.append(element("div", "fil-beam"), hours, cloth, fringe, shuttle, now);
    const side = element("div", "fil-side");
    const caption = element("p", "fil-caption");
    const list = element("ul", "fil-legend");
    list.setAttribute("aria-label", "Fils tissés par famille");
    side.append(caption, list);
    body.append(loom, side);
    section.append(title, body);
    aside.prepend(section);
    return { section, verb, loom, hours, cloth, fringe, shuttle, now, caption, list };
  }

  function refreshDay() {
    card ||= buildCard();
    if (!card) return;
    const dateKey = journal.date();
    const day = journal.get().days[dateKey] || { entries: [] };
    const knotted = day.entries.length > 0 && journal.reportLocked(day);
    const list = threads(day.entries);
    const fell = fellFor(dateKey, knotted, list);

    // Seuls les fils ajoutés pendant que ce jour est affiché se tissent sous les yeux,
    // et ils gardent leur animation si l'application redessine juste après.
    const stamp = Date.now();
    if (seen.key !== dateKey) seen = { key: dateKey, at: new Map(list.map(thread => [thread.id, 0])) };
    for (const thread of list) if (!seen.at.has(thread.id)) seen.at.set(thread.id, stamp);
    const fresh = new Map(reducedMotion.matches ? [] : list
      .map(thread => [thread.id, stamp - seen.at.get(thread.id)])
      .filter(([, elapsed]) => elapsed < WEAVE_MS));

    weave(card.cloth, list, fell, DAY_HEIGHT, { fresh, interactive: true });
    const tally = counts(list);
    legend(card.list, tally);

    const total = list.length;
    const isToday = fell > 0 && fell < 24;
    card.section.classList.toggle("is-knotted", knotted);
    card.verb.textContent = knotted ? "est nouée." : "se tisse.";
    card.fringe.hidden = !knotted;
    card.shuttle.hidden = !isToday;
    card.now.hidden = !isToday;
    if (isToday) {
      const top = `${10 + (fell / 24) * DAY_HEIGHT}px`;
      card.shuttle.style.top = top;
      card.now.style.top = top;
      card.now.textContent = clock(fell);
      if ([...fresh.values()].includes(0)) {
        card.shuttle.classList.remove("fil-throw");
        void card.shuttle.offsetWidth;
        card.shuttle.classList.add("fil-throw");
      }
    }
    // Une heure trop proche de la navette céderait sa place au repère « maintenant ».
    card.hours.querySelectorAll("span").forEach(label => {
      label.style.visibility = isToday && Math.abs(Number(label.dataset.hour) - fell) < 1.6 ? "hidden" : "";
    });

    const threadsLabel = plural(total, "fil");
    let caption;
    if (fell === 0) caption = "Cette journée n’a pas encore commencé. Ses fils de chaîne attendent.";
    else if (!total) caption = "Aucun fil pour l’instant. Chaque entrée ajoutée se tisse à son heure.";
    else if (knotted) caption = `Journée nouée : ${threadsLabel}. Le tissu est terminé, sa frange est faite.`;
    else if (isToday) caption = `${clock(fell)} · ${threadsLabel} tissé${total > 1 ? "s" : ""}. Sous la navette, le reste de la journée reste ouvert. Touche un fil pour retrouver son moment.`;
    else caption = `Journée tissée : ${threadsLabel}. Touche un fil pour retrouver son moment.`;
    card.caption.textContent = caption;

    const detail = ORDER.filter(kind => tally[kind]).map(kind => `${NAMES[kind]} ${tally[kind]}`).join(", ");
    card.loom.setAttribute("aria-label", `Tissu de la journée, de minuit en haut à minuit en bas : ${threadsLabel}${detail ? ` (${detail})` : ""}${knotted ? ", journée nouée" : ""}.`);
  }

  // Le timeline garde ses textes ; seule la pastille prend la teinture de son fil.
  function dyeTimeline() {
    const day = journal.get().days[journal.date()] || { entries: [] };
    const reversed = [...day.entries].reverse();
    document.querySelectorAll("#timeline .timeline-item").forEach((item, index) => {
      const entry = reversed[index];
      const icon = item.querySelector(".timeline-icon");
      if (!entry || !icon) return;
      icon.classList.add("fil-weave");
      icon.dataset.fil = KIND[entry.category] || "thought";
    });
  }

  // Les trente derniers jours : une colonne par jour, de minuit en haut à minuit en bas.
  function monthColumns() {
    const store = journal.get().days || {};
    const columns = [];
    for (let offset = TAPESTRY_DAYS - 1; offset >= 0; offset--) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - offset);
      const key = isoDate(d);
      const day = store[key];
      const entries = day?.entries || [];
      const knotted = entries.length > 0 && journal.reportLocked(day);
      const list = threads(entries);
      columns.push({ key, offset, date: d, list, fell: entries.length ? fellFor(key, knotted, list) : 0, filled: entries.length > 0 });
    }
    return columns;
  }

  // Une image SVG autonome de la tapisserie, générée sur l'appareil et jamais envoyée.
  function tapestrySvg(columns) {
    const width = 24, height = 384, left = 56, top = 96, scale = height / 24;
    const totalWidth = left + columns.length * width + 40;
    const totalHeight = top + height + 96;
    const pattern = ([light, shade], kind) => `<pattern id="t-${kind}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${shade}"/><rect width="4" height="4" fill="${light}"/><rect x="4" y="4" width="4" height="4" fill="${light}"/></pattern>`;
    const defs = Object.entries(DYES).map(([kind, dye]) => pattern(dye, kind)).join("")
      + `<pattern id="t-warp" width="6" height="8" patternUnits="userSpaceOnUse"><rect width="1.5" height="8" fill="#e9dec6" opacity=".7"/></pattern>`;
    const rect = (x, y, w, h, fill) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${Math.max(h, 2).toFixed(2)}" fill="${fill}"/>`;
    const body = columns.map((column, index) => {
      const x = left + index * width;
      let out = "";
      if (column.fell > 0) out += rect(x, top, width, column.fell * scale, "url(#t-free)");
      for (const thread of column.list) {
        if (thread.a >= column.fell) continue;
        out += rect(x, top + thread.a * scale, width, (Math.min(thread.b, column.fell) - thread.a) * scale, `url(#t-${thread.kind})`);
      }
      if (column.fell < 24) out += rect(x, top + column.fell * scale, width, (24 - column.fell) * scale, "url(#t-warp)");
      out += `<line x1="${x + width}" y1="${top}" x2="${x + width}" y2="${top + height}" stroke="#1c2350" stroke-opacity=".3"/>`;
      if (column.offset % 5 === 0) out += `<text x="${x + width / 2}" y="${top + height + 22}" text-anchor="middle" font-size="11" fill="#b4bbdd">${column.date.getDate()}</text>`;
      return out;
    }).join("");
    const first = columns[0].date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
    const last = columns.at(-1).date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}" width="${totalWidth}" height="${totalHeight}" font-family="Anybody, 'Arial Narrow', sans-serif">
<defs>${defs}</defs>
<rect width="100%" height="100%" fill="#1c2350"/>
<text x="${left}" y="52" font-size="34" font-weight="800" fill="#efe6d2">clair <tspan fill="#e7b53e">· fil à fil</tspan></text>
<text x="${left}" y="76" font-size="13" fill="#b4bbdd">Du ${first} au ${last}. Une colonne par jour, de minuit en haut à minuit en bas.</text>
<rect x="${left - 8}" y="${top - 12}" width="${columns.length * width + 16}" height="10" rx="5" fill="#8a5a35"/>
${[0, 6, 12, 18, 24].map(h => `<text x="${left - 12}" y="${top + h * scale + 4}" text-anchor="end" font-size="10" fill="#b4bbdd">${h} h</text>`).join("")}
${body}
</svg>`;
  }

  function downloadTapestry() {
    const blob = new Blob([tapestrySvg(monthColumns())], { type: "image/svg+xml" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `clair-tapisserie-${isoDate(Date.now())}.svg`;
    link.click();
    URL.revokeObjectURL(link.href);
    journal.toast?.("Tapisserie enregistrée sur cet appareil");
  }

  // La tapisserie des trente derniers jours, en tête de Tendances.
  let tapestry;
  function buildTapestry() {
    const heading = document.querySelector("#trendsView .dashboard-heading");
    if (!heading) return null;
    const section = element("section", "fil-card fil-tapestry-card");
    section.setAttribute("aria-labelledby", "filTapestryTitle");
    const title = element("h2");
    title.id = "filTapestryTitle";
    title.append("Trente jours, ", element("em", "", "fil à fil."));
    const caption = element("p", "fil-caption", "Une colonne par jour, de minuit en haut à minuit en bas. Un jour sans entrée reste en fils de chaîne.");
    const wrap = element("div", "fil-tapestry-wrap");
    const hours = element("div", "fil-hours");
    hours.setAttribute("aria-hidden", "true");
    const height = window.matchMedia("(max-width: 580px)").matches ? 240 : 288;
    for (const h of [0, 6, 12, 18, 24]) {
      const label = element("span", "", `${h} h`);
      label.style.top = `${(h / 24) * height}px`;
      hours.append(label);
    }
    const cloth = element("div", "fil-tapestry");
    cloth.setAttribute("role", "img");
    const days = element("div", "fil-days");
    days.setAttribute("aria-hidden", "true");
    const list = element("ul", "fil-legend");
    list.setAttribute("aria-label", "Fils tissés sur trente jours, par famille");
    const actions = element("div", "fil-actions");
    const save = element("button", "button outline", "Garder ma tapisserie");
    save.type = "button";
    save.addEventListener("click", downloadTapestry);
    const note = element("p", "share-help", "Image SVG créée sur cet appareil. Elle montre les heures de tes moments : garde-la privée.");
    actions.append(save, note);
    wrap.append(element("div", "fil-beam"), hours, cloth, days);
    section.append(title, caption, wrap, list, actions);
    heading.after(section);
    return { cloth, days, list, height };
  }

  function refreshTapestry() {
    tapestry ||= buildTapestry();
    if (!tapestry) return;
    const columns = monthColumns();
    const all = columns.flatMap(column => column.list);
    const filled = columns.filter(column => column.filled).length;
    tapestry.cloth.replaceChildren(...columns.map(column => {
      const day = element("div", "fil-day");
      weave(day, column.list, column.fell, tapestry.height);
      return day;
    }));
    tapestry.days.replaceChildren(...columns.map(column => element("span", column.offset % 5 === 0 ? "fil-mark" : "", String(column.date.getDate()))));
    legend(tapestry.list, counts(all));
    tapestry.cloth.setAttribute("aria-label", `Tapisserie des trente derniers jours : ${plural(filled, "jour")} renseigné${filled > 1 ? "s" : ""}, ${plural(all.length, "fil")} au total.`);
  }

  // « Ton rythme » : les mesures de rythme.js, présentées sans jugement.
  // Les repères sont des valeurs observées dans les études citées, jamais des objectifs.
  const SOURCES = [
    ["Phillips et al., Scientific Reports, 2017 : indice de régularité du sommeil", "https://doi.org/10.1038/s41598-017-03171-4"],
    ["Van Someren et al., Chronobiology International, 1999 : stabilité inter-journalière", "https://doi.org/10.3109/07420529908998724"],
    ["Wittmann et al., Chronobiology International, 2006 : décalage horaire social", "https://doi.org/10.1080/07420520500545979"],
    ["Fischer, Vetter et Roenneberg, Scientific Reports, 2016 : déviation de phase composite", "https://doi.org/10.1038/srep38601"],
    ["Gill et Panda, Cell Metabolism, 2015 : durée quotidienne d’alimentation", "https://doi.org/10.1016/j.cmet.2015.09.005"],
    ["Zerón-Rugerio et al., Nutrients, 2019 : décalage horaire alimentaire", "https://doi.org/10.3390/nu11122980"],
    ["Fischer, Klerman et Phillips, Sleep, 2021 : propriétés des mesures de régularité", "https://doi.org/10.1093/sleep/zsab103"]
  ];

  function rhythmRows(result) {
    const R = window.ClairRythme;
    const time = R.formatMinutes;
    const missing = metric => `Encore ${Math.max(0, metric.need - metric.n)} ${metric.unit} pour calculer (${metric.n}/${metric.need}).`;
    const row = (fil, label, metric, value, detail, landmark) => ({ fil, label, ready: metric.value !== null, value: metric.value !== null ? value : "—", detail: metric.value !== null ? detail : missing(metric), landmark });
    const sri = result.sleepRegularity, is = result.interdailyStability, sjl = result.socialJetlag, cpdSleep = result.sleepTimingDeviation;
    const eat = result.eatingDuration, ejl = result.eatingJetlag, cpdMeal = result.firstMealDeviation;
    return [
      row("sleep", "Régularité du sommeil", sri, `${sri.value} / 100`,
        `Probabilité d’être dans le même état, endormi ou éveillé, à 24 h d’intervalle. 100 : mêmes horaires chaque jour. Sur ${sri.n} paires de nuits consécutives.`),
      row("sleep", "Stabilité du motif de sommeil", is, is.value?.toLocaleString("fr-FR"),
        `Ressemblance de chaque nuit au profil moyen de la période, de 0 à 1. Sur ${is.n} nuits.`),
      row("sleep", "Écart semaine et week-end, sommeil", sjl, time(sjl.value),
        `Écart entre le milieu de tes nuits du week-end (${sjl.midFree !== undefined ? R.formatClock(sjl.midFree) : "—"}) et de la semaine (${sjl.midWork !== undefined ? R.formatClock(sjl.midWork) : "—"}).`,
        "Repère : 1 h 42 en moyenne chez 1 106 adultes de 18 à 25 ans (Zerón-Rugerio et al., 2019)."),
      row("sleep", "Variation du milieu de la nuit", cpdSleep, time(cpdSleep.value),
        `Écart moyen combiné à ton heure habituelle (${cpdSleep.reference !== undefined ? R.formatClock(cpdSleep.reference) : "—"}) et à la veille.`),
      row("food", "Fenêtre des repas", eat, time(eat.value),
        `De ${eat.start !== undefined ? R.formatClock(eat.start) : "—"} à ${eat.end !== undefined ? R.formatClock(eat.end) : "—"} : intervalle qui contient 95 % de tes repas, compté depuis 4 h. Médiane d’une journée : ${time(eat.dailyMedian)}.`,
        "Repère : médiane de 14 h 45 chez les adultes suivis par Gill et Panda (2015)."),
      row("food", "Écart semaine et week-end, repas", ejl, time(ejl.value),
        "Écart entre le milieu de ta période de repas le week-end et en semaine.",
        "Repère : 1 h 18 en moyenne dans la cohorte de Zerón-Rugerio et al. (2019)."),
      row("food", "Variation du premier repas", cpdMeal, time(cpdMeal.value),
        `Écart moyen combiné à l’heure habituelle de ton premier repas (${cpdMeal.reference !== undefined ? R.formatClock(cpdMeal.reference) : "—"}) et à la veille.`)
    ];
  }

  let rhythm;
  function buildRhythm(after) {
    const section = element("section", "fil-card fil-rhythm");
    section.setAttribute("aria-labelledby", "filRhythmTitle");
    const title = element("h2");
    title.id = "filRhythmTitle";
    title.append("Ton ", element("em", "", "rythme."));
    const lead = element("p", "fil-caption", "Sept mesures de chronobiologie, calculées sur cet appareil à partir des heures que tu as déclarées sur les trente derniers jours. Elles décrivent un rythme : ce ne sont ni des notes ni des conseils.");
    const grid = element("div", "fil-rhythm-grid");
    const coverage = element("p", "share-help");
    const method = element("details", "fil-method");
    const summary = element("summary", "", "Méthode et sources");
    const notes = element("ul");
    for (const text of [
      "L’heure portée par une entrée de sommeil est lue comme l’heure du réveil. Sans heure déclarée, une saisie faite entre 4 h et 12 h le jour même sert d’estimation.",
      "Les nuits qui se terminent un samedi ou un dimanche comptent comme jours libres, faute de calendrier de travail.",
      "Une saisie qui contient plusieurs aliments compte pour un seul repas. Les boissons ne sont pas comptées.",
      "Chaque mesure attend un minimum de jours avant d’apparaître : au moins une semaine pour la régularité et la fenêtre des repas.",
      "Ces mesures ne constituent ni un diagnostic ni une recommandation. Pour toute question de santé, adresse-toi à un professionnel."
    ]) notes.append(element("li", "", text));
    const sources = element("ol", "fil-sources");
    for (const [label, href] of SOURCES) {
      const item = element("li");
      const link = element("a", "", label);
      link.href = href;
      link.rel = "noreferrer";
      link.target = "_blank";
      item.append(link);
      sources.append(item);
    }
    method.append(summary, notes, sources);
    section.append(title, lead, grid, coverage, method);
    after.after(section);
    return { grid, coverage };
  }

  function refreshRhythm() {
    if (!window.ClairRythme) return;
    const anchor = document.querySelector("#trendsView .fil-tapestry-card");
    if (!anchor) return;
    rhythm ||= buildRhythm(anchor);
    const result = window.ClairRythme.analyze(journal.get(), { endKey: isoDate(Date.now()), days: TAPESTRY_DAYS });
    rhythm.grid.replaceChildren(...rhythmRows(result).map(row => {
      const article = element("article", row.ready ? "fil-metric" : "fil-metric is-pending");
      const head = element("div", "fil-metric-head");
      const swatch = element("i", "fil-weave");
      swatch.dataset.fil = row.fil;
      swatch.setAttribute("aria-hidden", "true");
      head.append(swatch, element("h3", "", row.label));
      article.append(head, element("strong", "", row.value), element("p", "", row.detail));
      if (row.ready && row.landmark) article.append(element("small", "", row.landmark));
      return article;
    }));
    const { nights, declaredNights, mealDays } = result.coverage;
    rhythm.coverage.textContent = `Données utilisées : ${plural(nights, "nuit")} (dont ${declaredNights} avec une heure de réveil déclarée), ${plural(mealDays, "jour")} avec repas.`;
  }

  function refresh() {
    try {
      refreshDay();
      dyeTimeline();
      refreshTapestry();
      refreshRhythm();
    } catch (error) {
      console.warn("Fil : rendu du tissu impossible", error);
    }
  }

  window.ClairFil = { refresh, threads, fellFor, tapestrySvg };
  refresh();
  // La navette avance avec l'heure, sans relire le journal plus d'une fois par minute.
  setInterval(() => { if (!document.hidden) refreshDay(); }, 60_000);
})();
