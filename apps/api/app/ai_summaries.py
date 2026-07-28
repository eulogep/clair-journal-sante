from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .config import Settings, get_settings
from .dependencies import CurrentUser, DbSession
from .progress_charts import read_progress_charts
from .schemas import AISummaryRequest, AISummaryResponse, ProgressSeries


router = APIRouter(prefix="/v1", tags=["ai-summaries"])
Period = Literal["daily", "weekly", "monthly"]
PERIOD_DAYS: dict[Period, int] = {"daily": 1, "weekly": 7, "monthly": 30}
CHART_PERIOD: dict[Period, int] = {"daily": 7, "weekly": 30, "monthly": 90}
PERIOD_LABELS: dict[Period, str] = {
    "daily": "la journée",
    "weekly": "la semaine",
    "monthly": "le mois",
}
DISCLAIMER = (
    "Résumé descriptif de données déclarées ou estimées. Il ne constitue ni un "
    "diagnostic, ni une prescription, ni un avis médical."
)
CAUTIOUS_NOTE = (
    "Ces observations servent uniquement au suivi de coaching. Pour une question "
    "de santé qui dépasse ce cadre, adresse-toi à un professionnel de santé."
)
FORBIDDEN_PATTERNS = (
    r"\bdiagnosti\w*",
    r"\bmaladi\w*",
    r"\bpatholog\w*",
    r"\bcarence\w*",
    r"\btrouble\w*",
    r"\bprescri\w*",
    r"\btraitement\w*",
    r"\brisque\s+(?:de|d['’])",
    r"\btu\s+(?:as|souffres?)\b",
    r"\bv[ou]s\s+(?:avez|souffrez)\b",
)


class ProviderSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    headline: str = Field(min_length=1, max_length=160)
    observations: list[str] = Field(min_length=1, max_length=6)
    cautious_note: str = Field(min_length=1, max_length=300)


PROVIDER_OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "headline": {"type": "string", "minLength": 1, "maxLength": 160},
        "observations": {
            "type": "array",
            "minItems": 1,
            "maxItems": 6,
            "items": {"type": "string", "minLength": 1, "maxLength": 300},
        },
        "cautious_note": {"type": "string", "minLength": 1, "maxLength": 300},
    },
    "required": ["headline", "observations", "cautious_note"],
    "additionalProperties": False,
}

SUMMARY_SYSTEM_PROMPT = """
Tu reformules un résumé de suivi de coaching santé en français clair et prudent.
Règles absolues :
- utilise uniquement les faits structurés fournis et n'ajoute aucun fait ;
- ne pose aucun diagnostic et ne conclus à aucune maladie, pathologie ou carence ;
- ne prescris ni traitement, ni alimentation, ni activité ;
- n'exprime aucune certitude clinique et n'estime aucun risque de maladie ;
- conserve explicitement les mots « déclaré » et « estimé » lorsqu'ils existent ;
- ne masque pas les données manquantes et n'infère jamais une valeur absente ;
- formule seulement des observations descriptives ;
- la note finale doit rappeler la limite du coaching et orienter vers un
  professionnel de santé si la question dépasse ce cadre ;
- n'inclus aucune donnée personnelle ni aucun texte source.
Appelle obligatoirement la fonction controlled_health_summary.
""".strip()


@dataclass(frozen=True)
class SummaryDraft:
    student_id: str
    student_name: str
    period: Period
    date_from: date
    date_to: date
    observations: list[str]
    missing_data: list[str]
    authorized_metrics: list[str]

    @property
    def headline(self) -> str:
        return f"Résumé descriptif de {PERIOD_LABELS[self.period]}"


def _values(series: ProgressSeries, start: date, end: date) -> list[float]:
    return [
        point.value
        for point in series.points
        if start <= point.date <= end and point.value is not None
    ]


def _display(value: float, decimals: int = 1) -> str:
    rounded = round(value, decimals)
    return str(int(rounded)) if rounded.is_integer() else str(rounded).replace(".", ",")


def _comparison(
    label: str,
    unit: str,
    current: list[float],
    previous: list[float],
) -> str | None:
    if not current or not previous:
        return None
    current_average = sum(current) / len(current)
    previous_average = sum(previous) / len(previous)
    difference = current_average - previous_average
    if abs(difference) < 0.05:
        return f"La moyenne de {label} est stable par rapport à la période précédente."
    direction = "plus élevée" if difference > 0 else "plus basse"
    return (
        f"La moyenne de {label} est {_display(abs(difference))} {unit} "
        f"{direction} que sur la période précédente."
    )


def _build_observations(
    series_by_metric: dict[str, ProgressSeries],
    period: Period,
    start: date,
    end: date,
    previous_start: date,
    previous_end: date,
) -> tuple[list[str], list[str]]:
    span = PERIOD_DAYS[period]
    observations: list[str] = []
    missing: list[str] = []

    reports = series_by_metric.get("report_frequency")
    if reports:
        count = int(sum(_values(reports, start, end)))
        observations.append(
            f"{count} rapport{'s' if count != 1 else ''} finalisé"
            f"{'s' if count != 1 else ''} sur {span} jour{'s' if span != 1 else ''}."
        )

    sleep = series_by_metric.get("sleep")
    if sleep:
        current = _values(sleep, start, end)
        if current:
            comparison = (
                _comparison(
                    "sommeil déclaré",
                    "h",
                    current,
                    _values(sleep, previous_start, previous_end),
                )
                if period != "daily"
                else None
            )
            observations.append(
                comparison
                or (
                    f"Sommeil déclaré renseigné sur {len(current)} jour"
                    f"{'s' if len(current) != 1 else ''}, avec une moyenne de "
                    f"{_display(sum(current) / len(current))} h."
                )
            )
        else:
            missing.append("Aucune donnée de sommeil déclarée sur la période.")

    protein = series_by_metric.get("protein")
    if protein:
        current = _values(protein, start, end)
        if current:
            observations.append(
                f"Protéines estimées renseignées sur {len(current)} jour"
                f"{'s' if len(current) != 1 else ''} sur {span}."
            )
        else:
            missing.append("Aucune donnée de protéines estimées sur la période.")

    activity = series_by_metric.get("activity")
    if activity:
        current = _values(activity, start, end)
        if current:
            observations.append(
                f"Activité déclarée totale : {_display(sum(current), 0)} min "
                f"sur {len(current)} jour{'s' if len(current) != 1 else ''} renseigné"
                f"{'s' if len(current) != 1 else ''}."
            )
        else:
            missing.append("Aucune donnée d’activité déclarée sur la période.")

    hydration = series_by_metric.get("hydration")
    if hydration:
        current = _values(hydration, start, end)
        if current:
            observations.append(
                f"Hydratation déclarée renseignée sur {len(current)} jour"
                f"{'s' if len(current) != 1 else ''}, moyenne "
                f"{_display(sum(current) / len(current), 0)} ml par jour renseigné."
            )
        else:
            missing.append("Aucune donnée d’hydratation déclarée sur la période.")

    weight = series_by_metric.get("weight")
    if weight:
        current = _values(weight, start, end)
        if current:
            if len(current) > 1:
                difference = current[-1] - current[0]
                observations.append(
                    f"Poids déclaré : {_display(current[-1])} kg en dernière valeur, "
                    f"soit un écart descriptif de {_display(difference)} kg depuis "
                    "la première valeur de la période."
                )
            else:
                observations.append(
                    f"Une valeur de poids déclaré est disponible : "
                    f"{_display(current[0])} kg."
                )
        else:
            missing.append("Aucune donnée de poids déclarée sur la période.")

    goals = series_by_metric.get("goals_completed")
    tasks = series_by_metric.get("tasks_completed")
    if goals or tasks:
        goal_count = int(sum(_values(goals, start, end))) if goals else 0
        task_count = int(sum(_values(tasks, start, end))) if tasks else 0
        observations.append(
            f"{goal_count} objectif{'s' if goal_count != 1 else ''} terminé"
            f"{'s' if goal_count != 1 else ''} et {task_count} tâche"
            f"{'s' if task_count != 1 else ''} complétée"
            f"{'s' if task_count != 1 else ''} sur la période."
        )

    energy = series_by_metric.get("energy")
    if energy:
        current = _values(energy, start, end)
        if current:
            observations.append(
                f"Énergie déclarée renseignée sur {len(current)} jour"
                f"{'s' if len(current) != 1 else ''}, moyenne "
                f"{_display(sum(current) / len(current))}/5."
            )
        else:
            missing.append("Aucune donnée d’énergie déclarée sur la période.")

    calories = series_by_metric.get("calories")
    if calories:
        current = _values(calories, start, end)
        if current:
            observations.append(
                f"Apports énergétiques estimés renseignés sur {len(current)} jour"
                f"{'s' if len(current) != 1 else ''}, moyenne "
                f"{_display(sum(current) / len(current), 0)} kcal par jour renseigné."
            )
        else:
            missing.append(
                "Aucune donnée d’apports énergétiques estimés sur la période."
            )

    if not observations:
        observations.append("Aucune donnée autorisée n’est disponible sur la période.")
    return observations[:6], missing[:6]


def build_summary_draft(
    db,
    user,
    payload: AISummaryRequest,
) -> SummaryDraft:
    chart_period = CHART_PERIOD[payload.period]
    chart_data = read_progress_charts(
        db=db,
        user=user,
        period=chart_period,
        student_id=payload.student_id,
        date_to=payload.date_to,
    )
    end = chart_data.date_to
    span = PERIOD_DAYS[payload.period]
    start = end - timedelta(days=span - 1)
    previous_end = start - timedelta(days=1)
    previous_start = previous_end - timedelta(days=span - 1)
    series_by_metric = {item.metric: item for item in chart_data.series}
    observations, missing = _build_observations(
        series_by_metric,
        payload.period,
        start,
        end,
        previous_start,
        previous_end,
    )
    return SummaryDraft(
        student_id=chart_data.student_id,
        student_name=chart_data.student_name,
        period=payload.period,
        date_from=start,
        date_to=end,
        observations=observations,
        missing_data=missing,
        authorized_metrics=sorted(series_by_metric),
    )


def _deepseek_arguments(payload: dict) -> str:
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices:
        raise ValueError("deepseek_missing_choices")
    message = choices[0].get("message", {})
    tool_calls = message.get("tool_calls")
    if not isinstance(tool_calls, list) or not tool_calls:
        raise ValueError("deepseek_missing_tool_call")
    function = tool_calls[0].get("function", {})
    if function.get("name") != "controlled_health_summary":
        raise ValueError("deepseek_wrong_tool")
    arguments = function.get("arguments")
    if not isinstance(arguments, str):
        raise ValueError("deepseek_missing_arguments")
    return arguments


def _is_safe(summary: ProviderSummary, draft: SummaryDraft) -> bool:
    text = " ".join(
        [summary.headline, *summary.observations, summary.cautious_note]
    ).lower()
    if any(re.search(pattern, text, flags=re.IGNORECASE) for pattern in FORBIDDEN_PATTERNS):
        return False
    allowed_numbers = set(
        re.findall(r"\d+(?:[.,]\d+)?", " ".join(draft.observations))
    )
    output_numbers = set(
        re.findall(r"\d+(?:[.,]\d+)?", " ".join(summary.observations))
    )
    return output_numbers.issubset(allowed_numbers)


class AISummaryGenerator:
    def __init__(
        self,
        settings: Settings,
        client: httpx.Client | None = None,
    ) -> None:
        self.settings = settings
        self.client = client

    def _deterministic(
        self,
        draft: SummaryDraft,
        fallback_reason: str | None,
    ) -> AISummaryResponse:
        return AISummaryResponse(
            student_id=draft.student_id,
            student_name=draft.student_name,
            period=draft.period,
            date_from=draft.date_from,
            date_to=draft.date_to,
            headline=draft.headline,
            observations=draft.observations,
            missing_data=draft.missing_data,
            cautious_note=CAUTIOUS_NOTE,
            disclaimer=DISCLAIMER,
            provider="deterministic",
            fallback_reason=fallback_reason,
            authorized_metrics=draft.authorized_metrics,
            generated_at=datetime.now(timezone.utc),
        )

    def generate(self, draft: SummaryDraft) -> AISummaryResponse:
        if not self.settings.deepseek_api_key:
            return self._deterministic(draft, "ai_api_key_missing")
        body = {
            "model": self.settings.deepseek_model,
            "messages": [
                {"role": "system", "content": SUMMARY_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": json.dumps(
                        {
                            "period": draft.period,
                            "date_from": draft.date_from.isoformat(),
                            "date_to": draft.date_to.isoformat(),
                            "authorized_metrics": draft.authorized_metrics,
                            "verified_observations": draft.observations,
                            "missing_data": draft.missing_data,
                        },
                        ensure_ascii=False,
                    ),
                },
            ],
            "thinking": {"type": "disabled"},
            "stream": False,
            "max_tokens": 900,
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": "controlled_health_summary",
                        "description": (
                            "Reformule uniquement les observations descriptives "
                            "autorisées."
                        ),
                        "parameters": PROVIDER_OUTPUT_SCHEMA,
                        "strict": True,
                    },
                }
            ],
            "tool_choice": {
                "type": "function",
                "function": {"name": "controlled_health_summary"},
            },
        }
        base_url = self.settings.deepseek_api_url.rstrip("/")
        endpoint = (
            base_url
            if base_url.endswith("/chat/completions")
            else f"{base_url}/chat/completions"
        )
        client = self.client or httpx.Client(
            timeout=self.settings.deepseek_timeout_seconds
        )
        try:
            response = client.post(
                endpoint,
                headers={
                    "Authorization": f"Bearer {self.settings.deepseek_api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            response.raise_for_status()
            parsed = ProviderSummary.model_validate_json(
                _deepseek_arguments(response.json())
            )
            if not _is_safe(parsed, draft):
                return self._deterministic(draft, "deepseek_safety_guard")
            return AISummaryResponse(
                student_id=draft.student_id,
                student_name=draft.student_name,
                period=draft.period,
                date_from=draft.date_from,
                date_to=draft.date_to,
                headline=parsed.headline,
                observations=parsed.observations,
                missing_data=draft.missing_data,
                cautious_note=parsed.cautious_note,
                disclaimer=DISCLAIMER,
                provider="deepseek",
                model=self.settings.deepseek_model,
                authorized_metrics=draft.authorized_metrics,
                generated_at=datetime.now(timezone.utc),
            )
        except (httpx.HTTPError, ValueError, ValidationError, json.JSONDecodeError) as exc:
            return self._deterministic(draft, type(exc).__name__)
        finally:
            if self.client is None:
                client.close()


def get_ai_summary_generator() -> AISummaryGenerator:
    return AISummaryGenerator(get_settings())


@router.post("/ai-summaries", response_model=AISummaryResponse)
def create_ai_summary(
    payload: AISummaryRequest,
    db: DbSession,
    user: CurrentUser,
    generator: Annotated[AISummaryGenerator, Depends(get_ai_summary_generator)],
) -> AISummaryResponse:
    return generator.generate(build_summary_draft(db, user, payload))
