(function () {
  const $ = id => document.getElementById(id);
  const SVG = "http://www.w3.org/2000/svg";
  const LOCAL_KEY = "clair-health-journal-v2";
  let context = null;
  let generation = 0;
  let displayed;

  function localCharts(period) {
    const end = new Date();
    const dates = [];
    for (let offset = period - 1; offset >= 0; offset--) {
      const day = new Date(end);
      day.setDate(end.getDate() - offset);
      dates.push([day.getFullYear(),String(day.getMonth()+1).padStart(2,"0"),String(day.getDate()).padStart(2,"0")].join("-"));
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
        .map(entry => category==="food" && entry.values?.grams===null && entry.values?.confidence==="très faible" ? null : entry.values?.[key]);
      if (!samples.length || samples.some(value=>!Number.isFinite(value))) return null;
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

  function weeklyMedianBand(points) {
    const weeks=[];
    for(let end=points.length;end>=7;end-=7){
      const block=points.slice(end-7,end);
      if(block.every(p=>Number.isFinite(p.value)))weeks.push(block.reduce((sum,p)=>sum+p.value,0)/7);
    }
    if(weeks.length<6)return null;
    weeks.sort((a,b)=>a-b);
    // Exact, two-sided sign interval for the population median of weekly means.
    let tail=1,coefficient=1,k=0;
    while(k+1<weeks.length/2){
      const next=coefficient*(weeks.length-k)/(k+1);
      if(2*(tail+next)/2**weeks.length>0.05)break;
      tail+=next;coefficient=next;k++;
    }
    return [weeks[k],weeks[weeks.length-1-k],weeks.length];
  }
  function comparison(points,unit){
    const n=Math.floor(points.length/2);
    const summarize=group=>{
      const values=group.map(p=>p.value).filter(Number.isFinite);
      if(!values.length)return "aucune mesure";
      const mean=values.reduce((a,b)=>a+b,0)/values.length;
      return mean.toLocaleString("fr-FR",{maximumFractionDigits:1})+" "+unit+" ("+values.length+"/"+n+" jours)";
    };
    return "Moyennes · "+n+" premiers jours : "+summarize(points.slice(0,n))+" · "+n+" derniers : "+summarize(points.slice(-n));
  }
  function chartSvg(series,band) {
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
    const low = Math.min(...values), high = Math.max(...values);
    let min = low, max = high;
    if (min === max) { min -= 1; max += 1; }
    const left = 92, right = 612;
    const x = index => left + index * (right - left) / Math.max(1, series.points.length - 1);
    const y = value => 178 - (value - min) * 140 / (max - min);
    for (const lineY of [38, 108, 178]) {
      const line = document.createElementNS(SVG, "line");
      line.setAttribute("x1", left); line.setAttribute("x2", right);
      line.setAttribute("y1", lineY); line.setAttribute("y2", lineY);
      line.setAttribute("class", "chart-grid-line"); svg.appendChild(line);
    }
    if(band){
      const rect=document.createElementNS(SVG,"rect");
      rect.setAttribute("x",left);rect.setAttribute("width",right-left);
      rect.setAttribute("y",y(band[1]));rect.setAttribute("height",Math.max(1,y(band[0])-y(band[1])));
      rect.setAttribute("class","chart-band");svg.appendChild(rect);
    }
    let previousY;
    let pathData = "";
    let drawing = false;
    series.points.forEach((point, index) => {
      if (point.value == null) { drawing = false; return; }
      const middle=x(index-.5).toFixed(1),px=x(index).toFixed(1),py=y(point.value).toFixed(1);
      pathData += drawing?` C ${middle} ${previousY} ${middle} ${py} ${px} ${py}`:` M ${px} ${py}`;
      previousY=py;
      drawing = true;
    });
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", pathData);
    path.setAttribute("class", "chart-line");
    svg.appendChild(path);
    series.points.forEach((point,index) => {
      if(point.value==null)return;
      const circle = document.createElementNS(SVG, "circle");
      circle.setAttribute("cx", x(index)); circle.setAttribute("cy", y(point.value));
      circle.setAttribute("r", series.points.length > 30 ? "2.5" : "4");
      circle.setAttribute("class", "chart-point");
      const title = document.createElementNS(SVG, "title");
      title.textContent = `${point.date} : ${point.value} ${series.unit}`;
      circle.appendChild(title); svg.appendChild(circle);
    });
    svgText(svg, left, 207, new Date(`${series.points[0].date}T12:00:00`).toLocaleDateString("fr-FR"));
    svgText(svg, right, 207, new Date(`${series.points.at(-1).date}T12:00:00`).toLocaleDateString("fr-FR"), "end");
    svgText(svg, left - 10, y(high) + 5, String(high), "end");
    if (low !== high) svgText(svg, left - 10, y(low) + 5, String(low), "end");
    return svg;
  }

  function render(data, source = "server") {
    displayed={data,source};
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
      const band=series.aggregation==="count"?null:weeklyMedianBand(series.points);
      card.append(heading, missing, chartSvg(series,band));
      if(band){
        const note=document.createElement("small");
        note.textContent=`Bande à 95 % ou plus pour la médiane des moyennes hebdomadaires : ${band[0].toFixed(1)} à ${band[1].toFixed(1)} ${series.unit} sur ${band[2]} semaines complètes, sous hypothèse de semaines indépendantes.`;
        card.append(note);
      }
      if($("compareCharts").checked){
        const label=document.createElement("p");label.textContent=comparison(series.points,series.unit);card.append(label);
      }
      grid.appendChild(card);
    }
    const reportSeries = data.series.find(item => item.metric === "report_frequency");
    const knownDates = new Set();
    data.series.filter(item => item.aggregation !== "count").forEach(item =>
      item.points.filter(point => point.value != null).forEach(point => knownDates.add(point.date)));
    const reports = reportSeries?.points.reduce((sum, point) => sum + (point.value || 0), 0) || 0;
    summary.innerHTML = `<article><span>Période</span><strong>${data.period_days} jours</strong></article><article><span>Jours renseignés</span><strong>${knownDates.size}</strong></article><article><span>Rapports finalisés</span><strong>${reports}</strong></article>`;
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
    const current=++generation;displayed=null;
    const period = Number($("chartPeriod").value);
    $("chartsError").textContent = "";
    $("chartsPeriodLabel").textContent = "";
    $("trendCards").replaceChildren();
    $("progressChartsGrid").textContent = "Calcul des séries…";
    if (!ClairApi.isAuthenticated()) {
      context = null;
      render(localCharts(period), "local");
      return;
    }
    try {
      const user=await ClairApi.me();
      if(current!==generation)return;
      context=user;
      $("chartStudentField").classList.toggle("hidden", context.role !== "coach");
      if (context.role === "coach" && !$("chartStudent").options.length) await populateCoachStudents();
      const studentId = context.role === "coach" ? $("chartStudent").value : "";
      if (context.role === "coach" && !studentId) {
        $("progressChartsGrid").innerHTML = '<div class="empty-state">Aucun élève lié.</div>';
        return;
      }
      const data=await ClairApi.getProgressCharts(period, studentId);
      if(current===generation)render(data);
    } catch (error) {
      if(current!==generation)return;
      if (context?.role === "coach") {
        $("progressChartsGrid").innerHTML = '<div class="empty-state">Graphiques temporairement indisponibles.</div>';
        $("chartsError").textContent = error.message;
      } else {
        render(localCharts(period), "local");
        $("chartsError").textContent = "Serveur indisponible : affichage des données locales.";
      }
    }
  }

  $("compareCharts").onchange=()=>{if(displayed)render(displayed.data,displayed.source)};
  $("refreshChartsBtn").onclick = load;
  $("chartPeriod").onchange = load;
  $("chartStudent").onchange = () => {
    window.ClairSummaries?.reset();
    load();
  };
  window.ClairCharts = { load, localCharts };
})();
