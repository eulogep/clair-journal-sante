import json
import math
from datetime import date, datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=12, max_length=200)
    consent_scope: str = "health-journal-storage"
    policy_version: str = "1.0"

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized.count("@") != 1 or "." not in normalized.rsplit("@", 1)[1]:
            raise ValueError("Adresse e-mail invalide")
        return normalized


class LoginRequest(BaseModel):
    email: str
    password: str


class PasswordChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=12, max_length=200)

    @model_validator(mode="after")
    def validate_new_password(self) -> "PasswordChangeRequest":
        if self.new_password == self.current_password:
            raise ValueError("Le nouveau mot de passe doit être différent")
        return self


class AccountDeleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    password: str = Field(min_length=1, max_length=200)


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


UserRole = Literal["student", "coach", "admin"]
FitnessLevel = Literal["beginner", "intermediate", "advanced"]


class CoachProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    first_name: str | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    professional_title: str | None = Field(default=None, max_length=160)
    biography: str | None = Field(default=None, max_length=2_000)
    specialties: list[str] | None = Field(default=None, max_length=20)
    phone: str | None = Field(default=None, max_length=40)

    @field_validator(
        "first_name", "last_name", "professional_title", "biography", "phone"
    )
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None

    @field_validator("specialties")
    @classmethod
    def normalize_specialties(cls, value: list[str] | None) -> list[str] | None:
        return normalize_profile_list(value)


class StudentProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    first_name: str | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    birth_date: date | None = None
    height_cm: float | None = Field(default=None, ge=50, le=300)
    target_weight_kg: float | None = Field(default=None, ge=20, le=500)
    fitness_level: FitnessLevel | None = None
    goals: list[str] | None = Field(default=None, max_length=20)
    dietary_preferences: list[str] | None = Field(default=None, max_length=20)
    allergies: list[str] | None = Field(default=None, max_length=20)
    physical_limitations: list[str] | None = Field(default=None, max_length=20)
    training_frequency: int | None = Field(default=None, ge=0, le=21)

    @field_validator("birth_date")
    @classmethod
    def reject_future_birth_date(cls, value: date | None) -> date | None:
        if value is not None and value > date.today():
            raise ValueError("La date de naissance ne peut pas être future")
        return value

    @field_validator("first_name", "last_name")
    @classmethod
    def normalize_name(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None

    @field_validator(
        "goals", "dietary_preferences", "allergies", "physical_limitations"
    )
    @classmethod
    def normalize_lists(cls, value: list[str] | None) -> list[str] | None:
        return normalize_profile_list(value)


def normalize_profile_list(value: list[str] | None) -> list[str] | None:
    if value is None:
        return None
    normalized: list[str] = []
    for item in value:
        cleaned = item.strip()
        if not cleaned:
            continue
        if len(cleaned) > 160:
            raise ValueError("Chaque élément est limité à 160 caractères")
        if cleaned not in normalized:
            normalized.append(cleaned)
    return normalized


class CoachProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    first_name: str | None
    last_name: str | None
    professional_title: str | None
    biography: str | None
    specialties: list[str]
    phone: str | None
    created_at: datetime
    updated_at: datetime


class StudentProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    first_name: str | None
    last_name: str | None
    birth_date: date | None
    height_cm: float | None
    target_weight_kg: float | None
    fitness_level: FitnessLevel | None
    goals: list[str]
    dietary_preferences: list[str]
    allergies: list[str]
    physical_limitations: list[str]
    training_frequency: int | None
    created_at: datetime
    updated_at: datetime


class CurrentUserResponse(BaseModel):
    id: str
    email: str
    role: UserRole
    coach_profile: CoachProfileResponse | None = None
    student_profile: StudentProfileResponse | None = None


class EntryCreate(BaseModel):
    date: date
    timezone: str = Field(default="Europe/Paris", max_length=64)
    category: Literal[
        "food",
        "activity",
        "sleep",
        "weight",
        "hydration",
        "digestion",
        "wellbeing",
        "symptom",
        "note",
    ]
    title: str = Field(min_length=1, max_length=500)
    source: str = Field(min_length=1, max_length=10_000)
    values: dict[str, Any] = Field(default_factory=dict)
    estimated: bool = False
    confidence: str | None = Field(default=None, max_length=32)

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError:
            raise ValueError("Fuseau horaire inconnu") from None
        return value

    @field_validator("values")
    @classmethod
    def validate_values(cls, value: dict[str, Any]) -> dict[str, Any]:
        encoded = json.dumps(value, allow_nan=False)
        if len(encoded.encode()) > 100_000:
            raise ValueError("Données extraites trop volumineuses")
        for key in (
            "grams",
            "calories",
            "protein",
            "carbs",
            "fat",
            "ml",
            "hours",
            "minutes",
            "kg",
        ):
            item = value.get(key)
            if item is not None and (
                not isinstance(item, (int, float))
                or isinstance(item, bool)
                or not math.isfinite(item)
                or item < 0
            ):
                raise ValueError(f"Valeur invalide pour {key}")
        return value


class EntryUpdate(BaseModel):
    expected_updated_at: datetime | None = None
    title: str | None = Field(default=None, min_length=1, max_length=500)
    source: str | None = Field(default=None, min_length=1, max_length=10_000)
    values: dict[str, Any] | None = None
    estimated: bool | None = None
    confidence: str | None = Field(default=None, max_length=32)

    @field_validator("values")
    @classmethod
    def validate_values(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is not None:
            EntryCreate.validate_values(value)
        return value


class EntryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    category: str
    title: str
    source: str
    values: dict[str, Any]
    estimated: bool
    confidence: str | None
    created_at: datetime
    updated_at: datetime


class DailyTotals(BaseModel):
    coverage: dict[str, Literal["missing", "partial", "complete"]] = Field(default_factory=dict)
    calories_estimated: float = 0
    protein_g: float = 0
    carbohydrates_g: float = 0
    fat_g: float = 0
    water_ml: float = 0


class DayResponse(BaseModel):
    id: str
    date: date
    timezone: str
    status: Literal["draft", "completed", "reviewed", "reopened"]
    entries: list[EntryResponse]
    totals: DailyTotals
    completed_at: datetime | None
    reviewed_at: datetime | None
    reviewed_by: str | None
    reopened_at: datetime | None
    created_at: datetime
    updated_at: datetime


class DayStatusUpdate(BaseModel):
    status: Literal[
        "open",
        "closed",
        "draft",
        "completed",
        "reviewed",
        "reopened",
    ]


class ProductResponse(BaseModel):
    code: str
    product_name: str
    brands: str | None = None
    quantity: str | None = None
    image_url: str | None = None
    nutrition_grade: str | None = None
    calories_100g: float | None = None
    protein_100g: float | None = None
    carbohydrates_100g: float | None = None
    fat_100g: float | None = None
    fiber_100g: float | None = None
    sodium_mg_100g: float | None = None
    calcium_mg_100g: float | None = None
    data_quality: Literal["complete", "partial", "missing"]
    source: str = "Open Food Facts"
    stale: bool = False


class ProductSearchResponse(BaseModel):
    query: str
    products: list[ProductResponse]
    source: str = "Open Food Facts"
    cached: bool = False


class PortionRequest(BaseModel):
    grams: float = Field(gt=0, le=10_000)


class PortionResponse(BaseModel):
    code: str
    product_name: str
    grams: float
    calories_estimated: float | None
    protein_g: float | None
    carbohydrates_g: float | None
    fat_g: float | None
    fiber_g: float | None
    sodium_mg: float | None = None
    calcium_mg: float | None = None
    confidence: Literal["medium", "low"]
    source: str = "Open Food Facts"


class FavoriteFoodRequest(BaseModel):
    default_grams: float = Field(default=100, gt=0, le=10_000)


class FavoriteFoodResponse(ProductResponse):
    default_grams: float
    favorited_at: datetime


class RecipeIngredientRequest(BaseModel):
    product_code: str = Field(pattern=r"^\d{8,14}$")
    grams: float = Field(gt=0, le=100_000)


class RecipeWrite(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    servings: int = Field(ge=1, le=100)
    ingredients: list[RecipeIngredientRequest] = Field(min_length=1, max_length=50)

    @field_validator("ingredients")
    @classmethod
    def unique_products(
        cls, value: list[RecipeIngredientRequest]
    ) -> list[RecipeIngredientRequest]:
        codes = [ingredient.product_code for ingredient in value]
        if len(codes) != len(set(codes)):
            raise ValueError(
                "Un produit ne peut apparaître qu'une fois dans une recette"
            )
        return value


class RecipeIngredientResponse(BaseModel):
    product_code: str
    product_name: str
    brands: str | None
    grams: float


class RecipeNutrition(BaseModel):
    calories_estimated: float | None
    protein_g: float | None
    carbohydrates_g: float | None
    fat_g: float | None
    fiber_g: float | None
    sodium_mg: float | None = None
    calcium_mg: float | None = None


class RecipeResponse(BaseModel):
    id: str
    name: str
    servings: int
    ingredients: list[RecipeIngredientResponse]
    nutrition_total: RecipeNutrition
    nutrition_per_serving: RecipeNutrition
    confidence: Literal["medium", "low"]
    created_at: datetime
    updated_at: datetime


class RecipePortionRequest(BaseModel):
    servings: float = Field(gt=0, le=100)


class RecipePortionResponse(BaseModel):
    recipe_id: str
    recipe_name: str
    servings: float
    calories_estimated: float | None
    protein_g: float | None
    carbohydrates_g: float | None
    fat_g: float | None
    fiber_g: float | None
    sodium_mg: float | None = None
    calcium_mg: float | None = None
    confidence: Literal["medium", "low"]


class AgentExtractRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5_000)
    date: date
    timezone: str = Field(default="Europe/Paris", max_length=64)

    @field_validator("text")
    @classmethod
    def normalize_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("La saisie ne peut pas être vide")
        return normalized

    @field_validator("timezone")
    @classmethod
    def validate_agent_timezone(cls, value: str) -> str:
        return EntryCreate.validate_timezone(value)


class AgentExtractResponse(BaseModel):
    entries: list[EntryCreate] = Field(max_length=8)
    uncertainties: list[str] = Field(default_factory=list, max_length=8)
    safety_message: str | None = None
    provider: Literal["openai", "deepseek", "deterministic"]
    model: str | None = None
    fallback_reason: str | None = None


class SharePermissions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    daily_summary: bool = True
    food_details: bool = False
    activity: bool = False
    hydration: bool = False
    weight: bool = False
    sleep: bool = False
    wellbeing: bool = False
    digestion: bool = False
    symptoms: bool = False
    notes: bool = False

    @model_validator(mode="after")
    def at_least_one_scope(self) -> "SharePermissions":
        if not any(self.model_dump().values()):
            raise ValueError("Le lien doit autoriser au moins une information")
        return self


class ShareCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    date_from: date
    date_to: date
    expires_in_days: int = Field(default=7, ge=1, le=90)
    permissions: SharePermissions

    @model_validator(mode="after")
    def validate_period(self) -> "ShareCreate":
        if self.date_to < self.date_from:
            raise ValueError("La date de fin précède la date de début")
        if (self.date_to - self.date_from).days > 366:
            raise ValueError("La période de partage est limitée à un an")
        return self


class ShareLinkResponse(BaseModel):
    id: str
    name: str
    date_from: date
    date_to: date
    permissions: SharePermissions
    status: Literal["active", "expired", "revoked"]
    expires_at: datetime
    revoked_at: datetime | None
    last_accessed_at: datetime | None
    access_count: int
    created_at: datetime


class ShareLinkCreateResponse(ShareLinkResponse):
    token: str
    url: str


class ShareAccessResponse(BaseModel):
    id: str
    accessed_at: datetime


class PublicShareRequest(BaseModel):
    token: str = Field(min_length=32, max_length=200)


class PublicShareEntry(BaseModel):
    category: str
    title: str
    values: dict[str, Any]
    estimated: bool
    confidence: str | None


class PublicShareDay(BaseModel):
    date: date
    totals: DailyTotals | None
    entries: list[PublicShareEntry]


class PublicShareResponse(BaseModel):
    name: str
    date_from: date
    date_to: date
    permissions: SharePermissions
    expires_at: datetime
    days: list[PublicShareDay]
    disclaimer: str


class CoachInvitationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    invited_email: str = Field(min_length=3, max_length=320)
    invited_first_name: str | None = Field(default=None, max_length=100)
    invited_last_name: str | None = Field(default=None, max_length=100)
    expires_in_days: int = Field(default=7, ge=1, le=30)

    @field_validator("invited_email")
    @classmethod
    def validate_invited_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized.count("@") != 1 or "." not in normalized.rsplit("@", 1)[1]:
            raise ValueError("Adresse e-mail invalide")
        return normalized

    @field_validator("invited_first_name", "invited_last_name")
    @classmethod
    def normalize_invited_name(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None


class CoachInvitationResponse(BaseModel):
    id: str
    invited_email: str
    invited_first_name: str | None
    invited_last_name: str | None
    status: Literal["active", "expired", "accepted", "declined", "revoked"]
    expires_at: datetime
    accepted_at: datetime | None
    declined_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime


class CoachInvitationCreateResponse(CoachInvitationResponse):
    token: str
    url: str


class InvitationTokenRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(min_length=32, max_length=200)


class CoachStudentPermissions(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    can_view_nutrition: bool = False
    can_view_activity: bool = False
    can_view_hydration: bool = False
    can_view_sleep: bool = False
    can_view_weight: bool = False
    can_view_wellbeing: bool = False
    can_view_digestion: bool = False
    can_view_symptoms: bool = False
    can_view_notes: bool = False
    can_view_progress_photos: bool = False
    can_comment: bool = False
    can_assign_goals: bool = False


class InvitationAcceptRequest(InvitationTokenRequest):
    permissions: CoachStudentPermissions = Field(
        default_factory=CoachStudentPermissions
    )


class InvitationResolveResponse(BaseModel):
    invited_first_name: str | None
    invited_last_name: str | None
    coach_name: str
    coach_professional_title: str | None
    expires_at: datetime


class CoachStudentRelationshipResponse(BaseModel):
    id: str
    coach_id: str
    student_id: str
    coach_name: str
    student_name: str
    status: Literal["pending", "accepted", "declined", "revoked"]
    permissions: CoachStudentPermissions
    invited_at: datetime
    accepted_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime
    updated_at: datetime


class CoachReportEntry(PublicShareEntry):
    id: str


class CoachDayResponse(BaseModel):
    id: str
    date: date
    status: Literal["draft", "completed", "reviewed", "reopened"]
    entries: list[CoachReportEntry]
    totals: DailyTotals
    completed_at: datetime | None
    reviewed_at: datetime | None
    reviewed_by: str | None
    reopened_at: datetime | None


class CoachReportSummary(BaseModel):
    student_id: str
    student_name: str
    date: date
    status: Literal["completed", "reviewed"]
    completed_at: datetime | None
    reviewed_at: datetime | None


class CoachWeightSummary(BaseModel):
    date: date
    kg: float


class CoachActivitySummary(BaseModel):
    date: date
    title: str


class CoachStudentDashboardCard(BaseModel):
    relationship_id: str
    student_id: str
    student_name: str
    authorized_categories: list[str]
    can_view_reports: bool
    last_report: CoachReportSummary | None
    completed_days_7: int | None
    has_completed_report_today: bool | None
    last_weight: CoachWeightSummary | None
    average_sleep_hours_7: float | None
    latest_activity: CoachActivitySummary | None
    unread_report_notifications: int


class CoachDashboardSummary(BaseModel):
    total_students: int
    active_students_7: int
    pending_invitations: int
    completed_reports_7: int
    unreviewed_reports: int
    unread_notifications: int


class CoachDashboardResponse(BaseModel):
    generated_at: datetime
    summary: CoachDashboardSummary
    students: list[CoachStudentDashboardCard]
    recent_reports: list[CoachReportSummary]


class GoalTaskWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    frequency: str = Field(default="once", min_length=1, max_length=50)
    target_value: float | None = Field(default=None, ge=0, le=1_000_000)
    unit: str | None = Field(default=None, max_length=50)
    start_date: date | None = None
    end_date: date | None = None

    @field_validator("title", "frequency")
    @classmethod
    def normalize_required_task_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Ce champ ne peut pas être vide")
        return normalized

    @field_validator("description", "unit")
    @classmethod
    def normalize_optional_task_text(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None

    @model_validator(mode="after")
    def validate_task_dates(self) -> "GoalTaskWrite":
        if (
            self.start_date is not None
            and self.end_date is not None
            and self.end_date < self.start_date
        ):
            raise ValueError("La date de fin précède la date de début")
        return self


class GoalCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    student_id: str = Field(min_length=1, max_length=36)
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    start_date: date
    target_date: date | None = None
    status: Literal["draft", "active"] = "active"
    priority: Literal["low", "medium", "high"] = "medium"
    tasks: list[GoalTaskWrite] = Field(default_factory=list, max_length=20)

    @field_validator("title")
    @classmethod
    def normalize_goal_title(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Le titre ne peut pas être vide")
        return normalized

    @field_validator("description")
    @classmethod
    def normalize_goal_description(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None

    @model_validator(mode="after")
    def validate_goal_dates(self) -> "GoalCreate":
        if self.target_date is not None and self.target_date < self.start_date:
            raise ValueError("La date cible précède la date de début")
        return self


class GoalUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    start_date: date | None = None
    target_date: date | None = None
    status: Literal["draft", "active", "completed", "cancelled", "expired"] | None = None
    priority: Literal["low", "medium", "high"] | None = None

    @field_validator("title")
    @classmethod
    def normalize_optional_goal_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            raise ValueError("Le titre ne peut pas être vide")
        return normalized

    @field_validator("description")
    @classmethod
    def normalize_optional_goal_description(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None


class TaskCompletionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    completion_date: date | None = None
    value: float | None = Field(default=None, ge=0, le=1_000_000)


class TaskCompletionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    task_id: str
    student_id: str
    completion_date: date
    value: float | None
    completed_at: datetime
    source: Literal["manual", "journal", "activity", "nutrition", "system"]


class GoalTaskResponse(BaseModel):
    id: str
    goal_id: str
    title: str
    description: str | None
    frequency: str
    target_value: float | None
    unit: str | None
    start_date: date | None
    end_date: date | None
    created_at: datetime
    completion_count: int
    completed_today: bool
    completions: list[TaskCompletionResponse]


class GoalResponse(BaseModel):
    id: str
    coach_id: str
    student_id: str
    coach_name: str
    student_name: str
    title: str
    description: str | None
    start_date: date
    target_date: date | None
    status: Literal["draft", "active", "completed", "cancelled", "expired"]
    priority: Literal["low", "medium", "high"]
    progress_percent: int
    tasks: list[GoalTaskResponse]
    created_at: datetime
    updated_at: datetime


class CoachCommentWrite(BaseModel):
    entry_id: str | None = Field(default=None, max_length=36)
    model_config = ConfigDict(extra="forbid")

    body: str = Field(min_length=1, max_length=4000)

    @field_validator("body")
    @classmethod
    def normalize_comment(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Le commentaire ne peut pas être vide")
        return normalized


class CoachCommentResponse(BaseModel):
    reply_to: str | None = None
    entry_id: str | None = None
    id: str
    coach_id: str
    student_id: str
    daily_report_id: str
    coach_name: str
    body: str
    created_at: datetime
    edited_at: datetime | None


class CloudConnectResponse(BaseModel):
    provider: Literal["onedrive"] = "onedrive"
    authorization_url: str
    expires_at: datetime


class CloudConnectionResponse(BaseModel):
    provider: Literal["onedrive"] = "onedrive"
    enabled: bool
    configured: bool
    connected: bool
    connected_at: datetime | None
    revoked_at: datetime | None
    scope: str | None


class ProgressPhotoResponse(BaseModel):
    id: str
    user_id: str
    category: Literal[
        "front", "side", "back", "arms", "legs", "abs", "meal", "scale", "other"
    ]
    capture_date: date
    original_filename: str
    mime_type: str
    size_bytes: int
    width: int
    height: int
    upload_status: Literal[
        "pending_upload", "uploading", "uploaded", "failed", "deleted"
    ]
    local_client_id: str
    note: str | None
    content_url: str | None
    weight_kg: float | None
    created_at: datetime
    updated_at: datetime


class ProgressPhotoNoteUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=1000)

    @field_validator("note")
    @classmethod
    def normalize_photo_note(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None


class ProgressPoint(BaseModel):
    date: date
    value: float | None


class ProgressSeries(BaseModel):
    metric: Literal[
        "weight",
        "calories",
        "protein",
        "carbohydrates",
        "fat",
        "hydration",
        "sleep",
        "energy",
        "activity",
        "report_frequency",
        "goals_completed",
        "tasks_completed",
    ]
    label: str
    unit: str
    aggregation: Literal["sum", "average", "latest", "count"]
    points: list[ProgressPoint]


class ProgressChartsResponse(BaseModel):
    student_id: str
    student_name: str
    period_days: Literal[7, 30, 90]
    date_from: date
    date_to: date
    series: list[ProgressSeries]
    disclaimer: str
    generated_at: datetime


class AISummaryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    period: Literal["daily", "weekly", "monthly"] = "weekly"
    student_id: str | None = None
    date_to: date | None = None


class AISummaryResponse(BaseModel):
    student_id: str
    student_name: str
    period: Literal["daily", "weekly", "monthly"]
    date_from: date
    date_to: date
    headline: str
    observations: list[str] = Field(max_length=6)
    missing_data: list[str] = Field(max_length=6)
    cautious_note: str
    disclaimer: str
    provider: Literal["deepseek", "deterministic"]
    model: str | None = None
    fallback_reason: str | None = None
    authorized_metrics: list[str]
    generated_at: datetime


class NotificationResponse(BaseModel):
    id: str
    recipient_id: str
    type: Literal[
        "coach_invitation_received",
        "coach_invitation_accepted",
        "coach_invitation_declined",
        "student_report_completed",
        "coach_report_reviewed",
        "coach_comment_added",
        "goal_assigned",
        "task_completed",
        "progress_photo_uploaded",
        "onedrive_connection_lost",
    ]
    title: str
    body: str
    related_entity_type: str
    related_entity_id: str
    read_at: datetime | None
    created_at: datetime
