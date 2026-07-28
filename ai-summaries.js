(function () {
  const $ = id => document.getElementById(id);

  function reset() {
    $("aiSummaryProvider").textContent = "À la demande";
    $("aiSummaryError").textContent = "";
    $("aiSummaryResult").className = "controlled-summary-result empty-state";
    $("aiSummaryResult").textContent =
      "Le résumé est généré uniquement lorsque tu le demandes.";
  }

  function list(items) {
    const root = document.createElement("ul");
    for (const item of items) {
      const row = document.createElement("li");
      row.textContent = item;
      root.appendChild(row);
    }
    return root;
  }

  function render(data) {
    const root = $("aiSummaryResult");
    const heading = document.createElement("h3");
    const note = document.createElement("p");
    const disclaimer = document.createElement("p");
    root.className = "controlled-summary-result";
    root.innerHTML = "";
    heading.textContent = data.headline;
    note.textContent = data.cautious_note;
    disclaimer.className = "summary-disclaimer";
    disclaimer.textContent = data.disclaimer;
    root.append(heading, list(data.observations));
    if (data.missing_data.length) {
      const missingHeading = document.createElement("h4");
      missingHeading.textContent = "Données manquantes";
      root.append(missingHeading, list(data.missing_data));
    }
    root.append(note, disclaimer);
    $("aiSummaryProvider").textContent = data.provider === "deepseek"
      ? `DeepSeek · ${data.model}`
      : "Résumé local sécurisé";
  }

  async function generate() {
    const button = $("generateAISummaryBtn");
    $("aiSummaryError").textContent = "";
    if (!ClairApi.isAuthenticated()) {
      $("aiSummaryError").textContent =
        "Connecte-toi pour générer un résumé contrôlé.";
      return;
    }
    button.disabled = true;
    button.textContent = "Génération…";
    try {
      const user = await ClairApi.me();
      const studentId = user.role === "coach" ? $("chartStudent").value : "";
      if (user.role === "coach" && !studentId) {
        throw new Error("Sélectionne d’abord un élève lié.");
      }
      render(
        await ClairApi.createAISummary(
          $("aiSummaryPeriod").value,
          studentId
        )
      );
    } catch (error) {
      $("aiSummaryError").textContent =
        error.message === "API_INDISPONIBLE"
          ? "Le serveur est indisponible. Aucun appel IA n’a été effectué."
          : error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Générer le résumé";
    }
  }

  $("generateAISummaryBtn").onclick = generate;
  $("aiSummaryPeriod").onchange = reset;
  window.ClairSummaries = { generate, reset, render };
})();
