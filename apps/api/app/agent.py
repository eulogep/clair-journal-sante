import json
import re
import unicodedata
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .config import Settings, get_settings
from .schemas import AgentExtractRequest, AgentExtractResponse, EntryCreate


ALLOWED_CATEGORIES = (
    "food",
    "activity",
    "sleep",
    "weight",
    "hydration",
    "digestion",
    "wellbeing",
    "symptom",
    "note",
)

SYSTEM_PROMPT = """Tu extrais uniquement les faits explicitement déclarés dans un journal santé.
Retourne au plus 8 entrées indépendantes. N'invente jamais une quantité, une valeur
nutritionnelle, une durée, une intensité ou un diagnostic. Une valeur absente reste null.
Conserve la phrase originale dans source. Une information médicale est enregistrée comme
symptom ou note, sans interprétation ni conseil. uncertainty explique brièvement toute
ambiguïté utile à confirmer; sinon null."""


class ModelValues(BaseModel):
    model_config = ConfigDict(extra="forbid")

    grams: float | None
    calories: float | None
    protein: float | None
    carbs: float | None
    fat: float | None
    ml: float | None
    hours: float | None
    minutes: float | None
    kg: float | None
    distance_km: float | None
    score: float | None
    notes: str | None


class ModelEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: str
    title: str = Field(min_length=1, max_length=500)
    source: str = Field(min_length=1, max_length=5_000)
    values: ModelValues
    estimated: bool
    confidence: str
    uncertainty: str | None


class ModelExtraction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entries: list[ModelEntry] = Field(max_length=8)


def _nullable_number() -> dict[str, Any]:
    return {"anyOf": [{"type": "number"}, {"type": "null"}]}


def _nullable_string() -> dict[str, Any]:
    return {"anyOf": [{"type": "string"}, {"type": "null"}]}


MODEL_VALUES_SCHEMA = {
    "type": "object",
    "properties": {
        "grams": _nullable_number(),
        "calories": _nullable_number(),
        "protein": _nullable_number(),
        "carbs": _nullable_number(),
        "fat": _nullable_number(),
        "ml": _nullable_number(),
        "hours": _nullable_number(),
        "minutes": _nullable_number(),
        "kg": _nullable_number(),
        "distance_km": _nullable_number(),
        "score": _nullable_number(),
        "notes": _nullable_string(),
    },
    "required": [
        "grams",
        "calories",
        "protein",
        "carbs",
        "fat",
        "ml",
        "hours",
        "minutes",
        "kg",
        "distance_km",
        "score",
        "notes",
    ],
    "additionalProperties": False,
}

MODEL_OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "entries": {
            "type": "array",
            "maxItems": 8,
            "items": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "enum": list(ALLOWED_CATEGORIES)},
                    "title": {"type": "string"},
                    "source": {"type": "string"},
                    "values": MODEL_VALUES_SCHEMA,
                    "estimated": {"type": "boolean"},
                    "confidence": {
                        "type": "string",
                        "enum": ["low", "medium", "high"],
                    },
                    "uncertainty": _nullable_string(),
                },
                "required": [
                    "category",
                    "title",
                    "source",
                    "values",
                    "estimated",
                    "confidence",
                    "uncertainty",
                ],
                "additionalProperties": False,
            },
        }
    },
    "required": ["entries"],
    "additionalProperties": False,
}


def _normalized(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.lower())
    return "".join(
        char for char in decomposed if not unicodedata.combining(char)
    ).replace("’", "'")


def safety_message(text: str) -> str | None:
    value = _normalized(text)
    urgent = (
        "douleur thoracique",
        "difficulte a respirer",
        "perte de connaissance",
        "sang dans les selles",
        "vomissements persistants",
        "malaise",
    )
    if any(term in value for term in urgent):
        return (
            "Ce symptôme dépasse le cadre d’un journal de suivi. Une évaluation "
            "par un professionnel de santé est préférable. S’il est intense, "
            "inhabituel ou peut constituer une urgence, contacte immédiatement "
            "les services d’urgence de ton pays."
        )
    if re.search(r"douleur (?:intense|forte)|symptome (?:persistant|repete)", value):
        return (
            "Ce symptôme mérite un avis professionnel, particulièrement s’il est "
            "intense, inhabituel ou persistant. Clair peut l’enregistrer, mais ne "
            "peut pas l’interpréter médicalement."
        )
    return None


def _entry(
    payload: AgentExtractRequest,
    category: str,
    title: str,
    values: dict[str, Any],
    *,
    estimated: bool = False,
    confidence: str | None = "high",
) -> EntryCreate:
    return EntryCreate(
        date=payload.date,
        timezone=payload.timezone,
        category=category,
        title=title,
        source=payload.text,
        values=values,
        estimated=estimated,
        confidence=confidence,
    )


def deterministic_extract(
    payload: AgentExtractRequest, fallback_reason: str | None = None
) -> AgentExtractResponse:
    text = payload.text
    value = _normalized(text).replace(",", ".")
    entries: list[EntryCreate] = []
    uncertainties: list[str] = []

    sleep = re.search(
        r"(?:dormi|sommeil(?: de)?)[^\d]{0,12}(\d+(?:\.\d+)?)\s*(?:h|heures?)",
        value,
    )
    if sleep:
        hours = float(sleep.group(1))
        entries.append(_entry(payload, "sleep", f"Sommeil : {hours:g} h", {"hours": hours}))

    weight = re.search(
        r"(?:pese|poids(?: de)?)[^\d]{0,12}(\d+(?:\.\d+)?)\s*kg", value
    )
    if weight:
        kg = float(weight.group(1))
        entries.append(_entry(payload, "weight", f"Poids : {kg:g} kg", {"kg": kg}))

    water = re.search(r"(\d+(?:\.\d+)?)\s*(ml|cl|l)\s+(?:d[' ]?)?eau", value)
    if water:
        amount = float(water.group(1))
        unit = water.group(2)
        ml = amount * (1000 if unit == "l" else 10 if unit == "cl" else 1)
        entries.append(
            _entry(payload, "hydration", f"Eau : {ml:g} ml", {"ml": ml})
        )

    activity = re.search(
        r"(?:fait|marche|marche|couru|course|velo|natation|entrainement)"
        r".{0,50}?(\d+(?:\.\d+)?)\s*(h|min|minutes?|heures?)",
        value,
    )
    if activity:
        duration = float(activity.group(1))
        unit = activity.group(2)
        minutes = duration * 60 if unit.startswith("h") else duration
        entries.append(
            _entry(
                payload,
                "activity",
                "Activité déclarée",
                {"minutes": minutes, "notes": text},
            )
        )

    foods = list(re.finditer(
        r"(\d+(?:\.\d+)?)\s*(kg|g)\s+(?:de\s+|d[' ]?)?"
        r"(?!et\b)([^.;]+?)(?=\s+et\s+\d|[.;]|$)",
        value,
    )
    )
    for food in foods:
        grams = float(food.group(1)) * (1000 if food.group(2) == "kg" else 1)
        name = food.group(3).strip()
        entries.append(
            _entry(
                payload,
                "food",
                f"{grams:g} g {name}",
                {"grams": grams},
                estimated=True,
                confidence="medium",
            )
        )
        uncertainties.append(
            f"{name} : valeurs nutritionnelles non calculées sans produit identifié"
        )
    if not foods and re.search(r"(?:mange|pris|consomme)\s+(?:de la |du |des |un |une )?([^.;]+)", value):
        named_food = re.search(
            r"(?:mange|pris|consomme)\s+(?:de la |du |des |un |une )?([^.;]+)",
            value,
        )
        assert named_food is not None
        name = named_food.group(1).strip()
        entries.append(
            _entry(
                payload,
                "food",
                f"{name} — quantité à confirmer",
                {"grams": None},
                estimated=True,
                confidence="low",
            )
        )
        uncertainties.append(f"{name} : indique la quantité réellement consommée")

    symptom_terms = (
        "douleur",
        "malaise",
        "vomissement",
        "respirer",
        "deshydratation",
        "sang dans les selles",
        "perte de connaissance",
    )
    if any(term in value for term in symptom_terms):
        entries.append(
            _entry(
                payload,
                "symptom",
                "Symptôme déclaré",
                {"notes": text, "privateByDefault": True},
            )
        )

    digestion_terms = ("ballonnement", "reflux", "transit", "selles", "digestion")
    found_digestion = [term for term in digestion_terms if term in value]
    if found_digestion and not any(entry.category == "symptom" for entry in entries):
        entries.append(
            _entry(
                payload,
                "digestion",
                "Observation digestive",
                {
                    "symptoms": found_digestion,
                    "notes": text,
                    "privateByDefault": True,
                },
            )
        )

    if not entries:
        entries.append(_entry(payload, "note", text, {}))

    return AgentExtractResponse(
        entries=entries[:8],
        uncertainties=uncertainties[:8],
        safety_message=safety_message(text),
        provider="deterministic",
        fallback_reason=fallback_reason,
    )


def _response_text(response: dict[str, Any]) -> str:
    for item in response.get("output", []):
        if item.get("type") != "message":
            continue
        for content in item.get("content", []):
            if content.get("type") == "refusal":
                raise ValueError("model_refusal")
            if content.get("type") == "output_text" and content.get("text"):
                return str(content["text"])
    raise ValueError("missing_output_text")


def _deepseek_arguments(response: dict[str, Any]) -> str:
    choices = response.get("choices") or []
    if not choices:
        raise ValueError("missing_choice")
    message = choices[0].get("message") or {}
    for call in message.get("tool_calls") or []:
        function = call.get("function") or {}
        if (
            function.get("name") == "extract_health_journal"
            and function.get("arguments")
        ):
            return str(function["arguments"])
    raise ValueError("missing_tool_call")


def _model_to_entry(
    payload: AgentExtractRequest, item: ModelEntry
) -> tuple[EntryCreate, str | None]:
    if item.category not in ALLOWED_CATEGORIES:
        raise ValueError("invalid_category")
    values = {
        key: value
        for key, value in item.values.model_dump().items()
        if value is not None
    }
    entry = _entry(
        payload,
        item.category,
        item.title.strip(),
        values,
        estimated=item.estimated,
        confidence=item.confidence,
    )
    return entry, item.uncertainty


class AgentExtractor:
    def __init__(
        self,
        settings: Settings,
        client: httpx.Client | None = None,
    ) -> None:
        self.settings = settings
        self.client = client

    def extract(self, payload: AgentExtractRequest) -> AgentExtractResponse:
        if self.settings.deepseek_api_key:
            return self._extract_deepseek(payload)
        if self.settings.openai_api_key:
            return self._extract_openai(payload)
        return deterministic_extract(payload, "ai_api_key_missing")

    def _convert(
        self,
        payload: AgentExtractRequest,
        parsed: ModelExtraction,
        provider: str,
        model: str,
    ) -> AgentExtractResponse:
        converted = [_model_to_entry(payload, item) for item in parsed.entries]
        if not converted:
            return deterministic_extract(payload, f"{provider}_empty_output")
        action_limit = max(1, min(self.settings.agent_max_actions, 8))
        return AgentExtractResponse(
            entries=[item[0] for item in converted][:action_limit],
            uncertainties=[
                item[1] for item in converted if item[1] is not None
            ][:action_limit],
            safety_message=safety_message(payload.text),
            provider=provider,
            model=model,
        )

    def _http_client(self, timeout: float) -> tuple[httpx.Client, bool]:
        return (
            (self.client, False)
            if self.client is not None
            else (httpx.Client(timeout=timeout), True)
        )

    def _extract_openai(self, payload: AgentExtractRequest) -> AgentExtractResponse:
        body = {
            "model": self.settings.openai_model,
            "store": False,
            "reasoning": {"effort": "low"},
            "input": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": (
                        f"Date locale : {payload.date.isoformat()}\n"
                        f"Fuseau : {payload.timezone}\n"
                        f"Saisie : {payload.text}"
                    ),
                },
            ],
            "text": {
                "verbosity": "low",
                "format": {
                    "type": "json_schema",
                    "name": "health_journal_extraction",
                    "schema": MODEL_OUTPUT_SCHEMA,
                    "strict": True,
                },
            },
        }
        client, should_close = self._http_client(
            self.settings.openai_timeout_seconds
        )
        try:
            response = client.post(
                f"{self.settings.openai_api_url.rstrip('/')}/responses",
                headers={
                    "Authorization": f"Bearer {self.settings.openai_api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            response.raise_for_status()
            parsed = ModelExtraction.model_validate_json(
                _response_text(response.json())
            )
            return self._convert(
                payload, parsed, "openai", self.settings.openai_model
            )
        except (httpx.HTTPError, ValueError, ValidationError, json.JSONDecodeError) as exc:
            return deterministic_extract(payload, type(exc).__name__)
        finally:
            if should_close:
                client.close()

    def _extract_deepseek(self, payload: AgentExtractRequest) -> AgentExtractResponse:
        body = {
            "model": self.settings.deepseek_model,
            "messages": [
                {
                    "role": "system",
                    "content": (
                        f"{SYSTEM_PROMPT}\n"
                        "Appelle obligatoirement la fonction extract_health_journal."
                    ),
                },
                {
                    "role": "user",
                    "content": (
                        f"Date locale : {payload.date.isoformat()}\n"
                        f"Fuseau : {payload.timezone}\n"
                        f"Saisie : {payload.text}"
                    ),
                },
            ],
            "thinking": {"type": "disabled"},
            "stream": False,
            "max_tokens": 1_600,
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": "extract_health_journal",
                        "description": (
                            "Retourne uniquement les faits structurés du journal santé."
                        ),
                        "parameters": MODEL_OUTPUT_SCHEMA,
                        "strict": True,
                    },
                }
            ],
            "tool_choice": {
                "type": "function",
                "function": {"name": "extract_health_journal"},
            },
        }
        client, should_close = self._http_client(
            self.settings.deepseek_timeout_seconds
        )
        base_url = self.settings.deepseek_api_url.rstrip("/")
        endpoint = (
            base_url
            if base_url.endswith("/chat/completions")
            else f"{base_url}/chat/completions"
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
            parsed = ModelExtraction.model_validate_json(
                _deepseek_arguments(response.json())
            )
            return self._convert(
                payload, parsed, "deepseek", self.settings.deepseek_model
            )
        except (httpx.HTTPError, ValueError, ValidationError, json.JSONDecodeError) as exc:
            return deterministic_extract(payload, type(exc).__name__)
        finally:
            if should_close:
                client.close()


def get_agent_extractor() -> AgentExtractor:
    return AgentExtractor(get_settings())
