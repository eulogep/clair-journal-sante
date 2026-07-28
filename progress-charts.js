(function () {
  const $ = id => document.getElementById(id);
  const SVG = "http://www.w3.org/2000/svg";
  const LOCAL_KEY = "clair-health-journal-v2";
  let context = null;

  function localCharts(period) {
    const end = new Date();
    const dates = [];
    for (let offset = period - 1; offset >= 0; offset--) {
      const day = new Date(end);
      day.setDate(end.getDate() - offset);
      dates.push(day.toISOString().slice(0, 10));
    }
    let store = { days: {} };
    try { store = JSON.parse(localStorage.getItem(LOCAL_KEY)) || store; } catch {}
    const definitions = [
      ["weight", "Poids", "kg", "latest"],
      ["calories", "Calories estimées", "kcal", "sum"],
      ["protein", "Protéines estimées", "g", "sum"],
      ["carbohydrates", "Glucides estimés", "g", "sum"],
      ["fat", "Lipides estimés", "g", "sum"],
      ["hydration", "Hydratation déclarée", "ml", "sum"],
      ["sleep", "Sommeil déclaré", "h", "sum"],
      ["activity", "Activité déclarée", "min", "sum"],
      ["report_frequency", "Rapports finalisés", "rapport", "count"]
    ];
    const valueFor = (metric, day) => {
      if (!day) return metric === "report_frequency" ? 0 : null;
      if (metric === "report_frequency") return ["completed", "reviewed", "closed"].includes(day.status) ? 1 : 0;
      const entries = day.entries || [];
      const mapping = {
        weight: ["weight", "kg"], calories: ["food", "calories"],
        protein: ["food", "protein"], carbohydrates: ["food", "carbs"],
        fat: ["food", "fat"], hydration: ["hydration", "ml"],
        sleep: ["sleep", "hours"], activity: ["activity", "minutes"]
      };
      const [category, key] = mapping[metric];
      const samples = entries.filter(entry => entry.category === category)
        .map(entry => entry.values?.[key]).filter(Number.isFinite);
      if (!samples.length) return null;
      return metric === "weight" ? samples.at(-1) : samples.reduce((sum, value) => sum + value, 0);
    };
    return {
      student_name: "Données locales",
      period_days: period,
      date_from: dates[0],
      date_to: dates.at(-1),
      series: definitions.map(([metric, label, unit, aggregation]) => ({
        metric, label, unit, aggregation,
        points: dates.map(date => ({ date, value: valueFor(metric, store.days?.[date]) }))
      }))
    };
  }

  function svgText(svg, x, y, content, anchor = "start") {
    const text = document.createElementNS(SVG, "text");
    text.setAttribute("x", x);
    text.setAttribute("y", y);
    text.setAttribute("text-anchor", anchor);
    text.textContent = content;
    svg.appendChild(text);
  }

  function chartSvg(series) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 640 220");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${series.label}, évolution sur la période`);
    const known = series.points.filter(point => point.value != null);
    if (!known.length) {
      svgText(svg, 320, 112, "Aucune donnée sur cette période", "middle");
      return svg;
    }
    const values = known.map(point => point.value);
    let min = Math.min(...values), max = Math.max(...values);
    if (min === max) { min -= 1; max += 1; }
    const x = index => 42 + index * 570 / Math.max(1, series.points.length - 1);
    const y = value => 178 - (value - min) * 140 / (max - min);
    for (const lineY of [38, 108, 178]) {
      const line = document.createElementNS(SVG, "line");
      line.setAttribute("x1", "42"); line.setAttribute("x2", "612");
      line.setAttribute("y1", lineY); line.setAttribute("y2", lineY);
      line.setAttribute("class", "chart-grid-line"); svg.appendChild(line);
    }
    let pathData = "";
    let drawing = false;
    series.points.forEach((point, index) => {
      if (point.value == null) { drawing = false; return; }
      pathData += `${drawing ? " L" : "M"} ${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`;
      drawing = true;
    });
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", pathData);
    path.setAttribute("class", "chart-line");
    svg.appendChild(path);
    known.forEach(point => {
      const index = series.points.indexOf(point);
      const circle = document.createElementNS(SVG, "circle");
      circle.setAttribute("cx", x(index)); circle.setAttribute("cy", y(point.value));
      circle.setAttribute("r", series.points.length > 30 ? "2.5" : "4");
      circle.setAttribute("class", "chart-point");
      const title = document.createElementNS(SVG, "title");
      title.textContent = `${point.date} : ${point.value} ${series.unit}`;
      circle.appendChild(title); svg.appendChild(circle);
    });
    svgText(svg, 42, 207, new Date(`${series.points[0].date}T12:00:00`).toLocaleDateString("fr-FR"));
    svgText(svg, 612, 207, new Date(`${series.points.at(-1).date}T12:00:00`).toLocaleDateString("fr-FR"), "end");
    svgText(svg, 35, 43, `${Math.max(...values)} ${series.unit}`, "end");
    svgText(svg, 35, 181, `${Math.min(...values)} ${series.unit}`, "end");
    return svg;
  }

  function render(data, source = "server") {
    $("chartsPeriodLabel").textContent = `${data.student_name} · du ${new Date(`${data.date_from}T12:00:00`).toLocaleDateString("fr-FR")} au ${new Date(`${data.date_to}T12:00:00`).toLocaleDateString("fr-FR")}${source === "local" ? " · mode local" : ""}`;
    const summary = $("trendCards");
    const grid = $("progressChartsGrid");
    summary.innerHTML = "";
    grid.innerHTML = "";
    for (const series of data.series) {
      const known = series.points.filter(point => point.value != null);
      const card = document.createElement("article");
      const heading = document.createElement("div");
      const title = document.createElement("h2");
      const metric = document.createElement("strong");
      const missing = document.createElement("small");
      card.className = "progress-chart-card";
      title.textContent = series.label;
      const latest = known.at(-1);
      metric.textContent = latest ? `${latest.value} ${series.unit}` : "—";
      missing.textContent = `${series.points.length - known.length} jour${series.points.length - known.length > 1 ? "s" : ""} sans donnée`;
      heading.append(title, metric);
      card.append(heading, missing, chartSvg(series));
      grid.appendChild(card);
    }
    const reportSeries = data.series.find(item => item.metric === "report_frequency");
    const knownDates = new Set();
    data.series.filter(item => item.aggregation !== "count").forEach(item =>
      item.points.filter(point => point.value != null).forEach(point => knownDates.add(point.date)));
    const reports = reportSeries?.points.reduce((sum, point) => sum + (point.value || 0), 0) || 0;
    summary.innerHTML = `<article><span>Période</span><strong>${data.period_days} jours</strong><p>Dates affichées explicitement.</p></article><article><span>Jours renseignés</span><strong>${knownDates.size}</strong><p>Les absences ne sont pas remplacées par zéro.</p></article><article><span>Rapports finalisés</span><strong>${reports}</strong><p>Comptage descriptif uniquement.</p></article>`;
    if (!data.series.length) grid.innerHTML = '<div class="empty-state">Aucune catégorie n’est autorisée pour ces graphiques.</div>';
  }

  async function populateCoachStudents() {
    const relationships = await ClairApi.listCoachRelationships();
    const accepted = relationships.filter(item => item.status === "accepted");
    const select = $("chartStudent");
    select.innerHTML = "";
    accepted.forEach(relationship => {
      const option = document.createElement("option");
      option.value = relationship.student_id;
      option.textContent = relationship.student_name;
      select.appendChild(option);
    });
    if (!accepted.length) {
      const option = document.createElement("option");
      option.value = ""; option.textContent = "Aucun élève lié";
      select.appendChild(option);
    }
  }

  async function load() {
    const period = Number($("chartPeriod").value);
    $("chartsError").textContent = "";
    $("progressChartsGrid").textContent = "Calcul des séries…";
    if (!ClairApi.isAuthenticated()) {
      context = null;
      render(localCharts(period), "local");
      return;
    }
    try {
      context = await ClairApi.me();
      $("chartStudentField").classList.toggle("hidden", context.role !== "coach");
      if (context.role === "coach" && !$("chartStudent").options.length) await populateCoachStudents();
      const studentId = context.role === "coach" ? $("chartStudent").value : "";
      if (context.role === "coach" && !studentId) {
        $("progressChartsGrid").innerHTML = '<div class="empty-state">Aucun élève lié.</div>';
        return;
      }
      render(await ClairApi.getProgressCharts(period, studentId));
    } catch (error) {
      if (context?.role === "coach") {
        $("progressChartsGrid").innerHTML = '<div class="empty-state">Graphiques temporairement indisponibles.</div>';
        $("chartsError").textContent = error.message;
      } else {
        render(localCharts(period), "local");
        $("chartsError").textContent = "Serveur indisponible : affichage des données locales.";
      }
    }
  }

  $("refreshChartsBtn").onclick = load;
  $("chartPeriod").onchange = load;
  $("chartStudent").onchange = () => {
    window.ClairSummaries?.reset();
    load();
  };
  window.ClairCharts = { load, localCharts };
})();
