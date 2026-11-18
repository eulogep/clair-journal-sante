import secrets
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from typing import Annotated

from fastapi import (
    Body,
    Depends,
    FastAPI,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import delete, select, text, update
from starlette.responses import JSONResponse
from sqlalchemy.exc import IntegrityError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .agent import AgentExtractor, get_agent_extractor
from .ai_summaries import router as ai_summaries_router
from .coaching import router as coaching_router
from .cloud_photos import router as cloud_photos_router
from .config import get_settings
from .dashboard import router as dashboard_router
from .database import Base, engine
from .dependencies import CurrentUser, DbSession
from .hardening import RateLimitMiddleware, SecurityHeadersMiddleware
from .goals_comments import router as goals_comments_router
from .models import (
    ConsentReceipt,
    Day,
    Entry,
    FavoriteFood,
    IdempotencyRecord,
    Recipe,
    ShareAccess,
    ShareLink,
    StudentProfile,
    User,
    utcnow,
)
from .openfoodfacts import (
    OpenFoodFactsClient,
    cache_to_response,
    get_open_food_facts_client,
    get_product,
    normalize_barcode,
    search_products,
)
from .profiles import router as profiles_router
from .progress_charts import router as progress_charts_router
from .reports import (
    complete_report_record,
    reopen_report_record,
    router as reports_router,
)
from .schemas import (
    AccountDeleteRequest,
    AgentExtractRequest,
    AgentExtractResponse,
    DayResponse,
    DayStatusUpdate,
    EntryCreate,
    EntryResponse,
    EntryUpdate,
    FavoriteFoodRequest,
    FavoriteFoodResponse,
    LoginRequest,
    PasswordChangeRequest,
    PortionRequest,
    PortionResponse,
    ProductResponse,
    ProductSearchResponse,
    RegisterRequest,
    RecipePortionRequest,
    RecipePortionResponse,
    RecipeResponse,
    RecipeWrite,
    PublicShareRequest,
    PublicShareResponse,
    ShareAccessResponse,
    ShareCreate,
    ShareLinkCreateResponse,
    ShareLinkResponse,
    TokenResponse,
)
from .recipes import (
    calculate_recipe_nutrition,
    get_owned_recipe,
    recipe_confidence,
    recipe_response,
    replace_recipe_ingredients,
    resolve_recipe_products,
)
from .security import create_access_token, hash_password, verify_password
from .sharing import (
    get_active_share_by_token,
    get_owned_share_link,
    public_share_response,
    share_link_response,
    token_digest,
)
from .services import (
    day_is_locked,
    day_response,
    entry_snapshot,
    find_idempotency,
    get_or_create_day,
    get_owned_day,
    get_owned_entry,
    request_hash,
    write_audit,
)


settings = get_settings()
# Révision Alembic attendue par ce code. En production, /ready refuse le trafic
# tant que la base n'a pas été migrée (les migrations sont appliquées à la main).
SCHEMA_REVISION = "0012_comment_entry"
DUMMY_PASSWORD_HASH = hash_password("invalid-password-used-only-for-timing")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.app_env in {"development", "test"}:
        Base.metadata.create_all(engine)
    yield


app = FastAPI(
    title="Clair Health Journal API",
    version="2.0.0",
    description="API privée du journal Clair. Elle n’effectue aucun diagnostic médical.",
    contact={"name": "Euloge Junior MABIALA"},
    lifespan=lifespan,
    docs_url=None if settings.app_env == "production" else "/docs",
    redoc_url=None if settings.app_env == "production" else "/redoc",
    openapi_url=None if settings.app_env == "production" else "/openapi.json",
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.hosts)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)
app.add_middleware(SecurityHeadersMiddleware)
if settings.rate_limit_enabled and settings.app_env != "test":
    app.add_middleware(
        RateLimitMiddleware,
        auth_limit=settings.auth_rate_limit,
        public_share_limit=settings.public_share_rate_limit,
        agent_limit=settings.agent_rate_limit,
        window_seconds=settings.rate_limit_window_seconds,
        trusted_proxies=settings.trusted_proxies,
    )
app.include_router(profiles_router)
app.include_router(coaching_router)
app.include_router(reports_router)
app.include_router(dashboard_router)
app.include_router(goals_comments_router)
app.include_router(cloud_photos_router)
app.include_router(progress_charts_router)
app.include_router(ai_summaries_router)


@app.get("/metrics", include_in_schema=False)
def process_metrics() -> Response:
    count = getattr(app.state, "responses", 0)
    return Response(f"# TYPE clair_responses_total counter\nclair_responses_total {count}\n",
                    media_type="text/plain; version=0.0.4")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def schema_is_current(db) -> bool:
    current = db.scalar(text("SELECT version_num FROM alembic_version"))
    return current == SCHEMA_REVISION


@app.get("/ready")
def readiness(db: DbSession) -> dict[str, str]:
    try:
        db.execute(text("SELECT 1"))
        schema_ok = settings.app_env != "production" or schema_is_current(db)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Base de données indisponible",
        ) from exc
    if not schema_ok:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Schéma de base de données non à jour",
        )
    return {"status": "ready"}


@app.post("/v1/agent/extract", response_model=AgentExtractResponse)
def extract_health_journal(
    payload: AgentExtractRequest,
    _: CurrentUser,
    extractor: Annotated[AgentExtractor, Depends(get_agent_extractor)],
) -> AgentExtractResponse:
    return extractor.extract(payload)


@app.post("/v1/public/shares/resolve", response_model=PublicShareResponse)
def resolve_public_share(
    payload: PublicShareRequest,
    db: DbSession,
    response: Response,
) -> PublicShareResponse:
    link = get_active_share_by_token(db, payload.token)
    if link is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lien de partage indisponible",
        )
    result = public_share_response(db, link)
    accessed_at = utcnow()
    db.add(ShareAccess(share_link_id=link.id, accessed_at=accessed_at))
    link.last_accessed_at = accessed_at
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    return result


@app.post(
    "/v1/shares",
    response_model=ShareLinkCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_share_link(
    payload: ShareCreate, db: DbSession, user: CurrentUser
) -> ShareLinkCreateResponse:
    token = secrets.token_urlsafe(32)
    link = ShareLink(
        user_id=user.id,
        name=payload.name.strip(),
        token_hash=token_digest(token),
        date_from=payload.date_from,
        date_to=payload.date_to,
        permissions=payload.permissions.model_dump(),
        expires_at=utcnow() + timedelta(days=payload.expires_in_days),
    )
    db.add(link)
    db.flush()
    write_audit(
        db,
        user.id,
        "create_share_link",
        None,
        None,
        {
            "share_id": link.id,
            "date_from": str(link.date_from),
            "date_to": str(link.date_to),
            "permissions": link.permissions,
            "expires_at": link.expires_at.isoformat(),
        },
    )
    db.commit()
    db.refresh(link)
    base = share_link_response(link)
    return ShareLinkCreateResponse(
        **base.model_dump(),
        token=token,
        url=f"{settings.public_web_url.rstrip('/')}/#share={token}",
    )


@app.get("/v1/shares", response_model=list[ShareLinkResponse])
def list_share_links(db: DbSession, user: CurrentUser) -> list[ShareLinkResponse]:
    links = db.scalars(
        select(ShareLink)
        .where(ShareLink.user_id == user.id)
        .order_by(ShareLink.created_at.desc())
    ).all()
    return [share_link_response(link) for link in links]


@app.post("/v1/shares/{share_id}/revoke", response_model=ShareLinkResponse)
def revoke_share_link(
    share_id: str, db: DbSession, user: CurrentUser
) -> ShareLinkResponse:
    link = get_owned_share_link(db, user.id, share_id)
    if link.revoked_at is None:
        link.revoked_at = utcnow()
        write_audit(
            db,
            user.id,
            "revoke_share_link",
            None,
            {"share_id": link.id, "revoked_at": None},
            {"share_id": link.id, "revoked_at": link.revoked_at.isoformat()},
        )
        db.commit()
        db.refresh(link)
    return share_link_response(link)


@app.get(
    "/v1/shares/{share_id}/accesses",
    response_model=list[ShareAccessResponse],
)
def list_share_accesses(
    share_id: str, db: DbSession, user: CurrentUser
) -> list[ShareAccessResponse]:
    link = get_owned_share_link(db, user.id, share_id)
    return [
        ShareAccessResponse(id=access.id, accessed_at=access.accessed_at)
        for access in link.accesses
    ]


@app.post(
    "/v1/auth/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(payload: RegisterRequest, db: DbSession) -> TokenResponse:
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cette adresse est déjà utilisée",
        )
    user = User(email=payload.email, password_hash=hash_password(payload.password))
    db.add(user)
    db.flush()
    db.add(StudentProfile(user_id=user.id))
    db.add(
        ConsentReceipt(
            user_id=user.id,
            scope=payload.consent_scope,
            accepted=True,
            policy_version=payload.policy_version,
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cette adresse est déjà utilisée",
        ) from None
    token, expires_in = create_access_token(user.id)
    return TokenResponse(access_token=token, expires_in=expires_in)


@app.post("/v1/auth/token", response_model=TokenResponse)
def login(payload: LoginRequest, db: DbSession) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    password_valid = verify_password(
        payload.password, user.password_hash if user else DUMMY_PASSWORD_HASH
    )
    if user is None or not password_valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Identifiants invalides"
        )
    token, expires_in = create_access_token(user.id)
    return TokenResponse(access_token=token, expires_in=expires_in)


@app.post("/v1/auth/password", response_model=TokenResponse)
def change_password(
    payload: PasswordChangeRequest, db: DbSession, user: CurrentUser
) -> TokenResponse:
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Mot de passe actuel incorrect",
        )
    user.password_hash = hash_password(payload.new_password)
    # Toutes les sessions existantes (autres appareils, jeton volé) sont révoquées ;
    # seul le jeton renvoyé ci-dessous reste valide.
    user.credentials_changed_at = utcnow()
    write_audit(db, user.id, "change_password", None, None, None)
    db.commit()
    token, expires_in = create_access_token(user.id)
    return TokenResponse(access_token=token, expires_in=expires_in)


@app.get("/v1/days", response_model=list[DayResponse])
def list_days(db: DbSession, user: CurrentUser, response: Response, limit: int = 30, before: date | None = None) -> list[DayResponse]:
    safe_limit = max(1, min(limit, 100))
    query = select(Day).where(Day.user_id == user.id)
    if before is not None:
        query = query.where(Day.date < before)
    days = db.scalars(query.order_by(Day.date.desc()).limit(safe_limit + 1)).unique().all()
    if len(days) > safe_limit:
        response.headers["X-Next-Before"] = days[safe_limit - 1].date.isoformat()
    return [day_response(day) for day in days[:safe_limit]]


@app.get("/v1/days/{day_date}", response_model=DayResponse)
def read_day(day_date: date, db: DbSession, user: CurrentUser) -> DayResponse:
    day = get_owned_day(db, user.id, day_date)
    if day is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Journée introuvable"
        )
    return day_response(day)


@app.put("/v1/days/{day_date}/status", response_model=DayResponse)
def update_day_status(
    day_date: date, payload: DayStatusUpdate, db: DbSession, user: CurrentUser
) -> DayResponse:
    day = get_owned_day(db, user.id, day_date)
    created = day is None
    if day is None:
        day = Day(user_id=user.id, date=day_date)
        db.add(day)
        db.flush()
    if payload.status in {"closed", "completed"}:
        return complete_report_record(db, user, day)
    if payload.status == "reviewed":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Seul un coach autorisé peut valider une relecture",
        )
    if created:
        db.commit()
        db.refresh(day)
        return day_response(day)
    return reopen_report_record(db, user, day)


@app.post(
    "/v1/entries", response_model=EntryResponse, status_code=status.HTTP_201_CREATED
)
def create_entry(
    payload: EntryCreate,
    db: DbSession,
    user: CurrentUser,
    idempotency_key: Annotated[
        str, Header(alias="Idempotency-Key", min_length=16, max_length=200)
    ],
) -> EntryResponse:
    digest = request_hash(payload)
    previous = find_idempotency(db, user.id, idempotency_key)
    if previous:
        if previous.request_hash != digest:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cette clé d’idempotence a déjà un autre contenu",
            )
        return EntryResponse.model_validate(previous.response)

    day = get_or_create_day(db, user.id, payload)
    entry = Entry(
        user_id=user.id,
        day_id=day.id,
        category=payload.category,
        title=payload.title,
        source=payload.source,
        values=payload.values,
        estimated=payload.estimated,
        confidence=payload.confidence,
    )
    db.add(entry)
    db.flush()
    snapshot = entry_snapshot(entry)
    write_audit(db, user.id, "create", entry, None, snapshot)
    response = EntryResponse.model_validate(entry)
    db.add(
        IdempotencyRecord(
            user_id=user.id,
            key=idempotency_key,
            request_hash=digest,
            response=response.model_dump(mode="json"),
            status_code="201",
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        previous = find_idempotency(db, user.id, idempotency_key)
        if previous and previous.request_hash == digest:
            return EntryResponse.model_validate(previous.response)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Conflit d’écriture"
        ) from None
    return response


@app.patch("/v1/entries/{entry_id}", response_model=EntryResponse)
def update_entry(
    entry_id: str, payload: EntryUpdate, db: DbSession, user: CurrentUser
) -> EntryResponse | JSONResponse:
    entry = get_owned_entry(db, user.id, entry_id)
    if day_is_locked(entry.day):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ce rapport doit être rouvert avant modification",
        )
    before = entry_snapshot(entry)
    changes = payload.model_dump(exclude_unset=True, exclude={"expected_updated_at"})
    if any(changes.get(key, "") is None for key in ("title", "source", "values", "estimated")):
        raise HTTPException(status_code=422, detail="Champ obligatoire vide")
    statement = update(Entry).where(Entry.id == entry.id, Entry.user_id == user.id)
    if payload.expected_updated_at is not None:
        statement = statement.where(Entry.updated_at == payload.expected_updated_at)
    applied = db.scalar(
        statement.values(**changes, updated_at=utcnow()).returning(Entry.id)
        .execution_options(synchronize_session=False)
    )
    if applied is None:
        db.rollback()
        current = get_owned_entry(db, user.id, entry_id)
        return JSONResponse(status_code=409, content={
            "detail": "entry_conflict",
            "server_entry": EntryResponse.model_validate(current).model_dump(mode="json"),
        })
    db.refresh(entry)
    write_audit(db, user.id, "update", entry, before, entry_snapshot(entry))
    db.commit()
    db.refresh(entry)
    return EntryResponse.model_validate(entry)


@app.delete("/v1/entries/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_entry(entry_id: str, db: DbSession, user: CurrentUser, expected_updated_at: datetime | None = None) -> Response:
    entry = get_owned_entry(db, user.id, entry_id)
    if day_is_locked(entry.day):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ce rapport doit être rouvert avant modification",
        )
    before = entry_snapshot(entry)
    write_audit(db, user.id, "delete", entry, before, None)
    statement = delete(Entry).where(Entry.id == entry.id, Entry.user_id == user.id)
    if expected_updated_at is not None:
        statement = statement.where(Entry.updated_at == expected_updated_at)
    if db.scalar(statement.returning(Entry.id)) is None:
        db.rollback()
        raise HTTPException(status_code=409, detail="entry_conflict")
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


RECENT_LOGIN_SECONDS = 300


@app.delete("/v1/account", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    request: Request,
    db: DbSession,
    user: CurrentUser,
    payload: Annotated[AccountDeleteRequest | None, Body()] = None,
) -> Response:
    # Suppression irréversible : un jeton seul (éventuellement volé) ne suffit pas.
    # Le mot de passe est exigé ; à défaut (anciens clients sans corps de requête),
    # une connexion de moins de cinq minutes fait office de réauthentification.
    if payload is not None:
        if not verify_password(payload.password, user.password_hash):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Mot de passe incorrect",
            )
    else:
        issued_at_ms = getattr(request.state, "token_issued_at_ms", 0)
        if time.time() * 1000 - issued_at_ms > RECENT_LOGIN_SECONDS * 1000:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Pour supprimer le compte, reconnecte-toi puis réessaie",
            )
    db.delete(user)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def favorite_food_response(favorite: FavoriteFood) -> FavoriteFoodResponse:
    product = cache_to_response(favorite.product)
    return FavoriteFoodResponse(
        **product.model_dump(),
        default_grams=favorite.default_grams,
        favorited_at=favorite.created_at,
    )


@app.get("/v1/foods/favorites", response_model=list[FavoriteFoodResponse])
def list_favorite_foods(db: DbSession, user: CurrentUser) -> list[FavoriteFoodResponse]:
    favorites = db.scalars(
        select(FavoriteFood)
        .where(FavoriteFood.user_id == user.id)
        .order_by(FavoriteFood.updated_at.desc())
    ).all()
    return [favorite_food_response(favorite) for favorite in favorites]


@app.put("/v1/foods/favorites/{code}", response_model=FavoriteFoodResponse)
def save_favorite_food(
    code: str,
    payload: FavoriteFoodRequest,
    db: DbSession,
    user: CurrentUser,
    client: Annotated[OpenFoodFactsClient, Depends(get_open_food_facts_client)],
) -> FavoriteFoodResponse:
    product = get_product(db, client, code)
    favorite = db.scalar(
        select(FavoriteFood).where(
            FavoriteFood.user_id == user.id,
            FavoriteFood.product_code == product.code,
        )
    )
    if favorite is None:
        favorite = FavoriteFood(user_id=user.id, product_code=product.code)
        db.add(favorite)
    favorite.default_grams = payload.default_grams
    db.commit()
    db.refresh(favorite)
    return favorite_food_response(favorite)


@app.delete("/v1/foods/favorites/{code}", status_code=status.HTTP_204_NO_CONTENT)
def delete_favorite_food(code: str, db: DbSession, user: CurrentUser) -> Response:
    normalized = normalize_barcode(code)
    favorite = db.scalar(
        select(FavoriteFood).where(
            FavoriteFood.user_id == user.id,
            FavoriteFood.product_code == normalized,
        )
    )
    if favorite is not None:
        db.delete(favorite)
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/v1/recipes", response_model=list[RecipeResponse])
def list_recipes(db: DbSession, user: CurrentUser) -> list[RecipeResponse]:
    recipes = db.scalars(
        select(Recipe)
        .where(Recipe.user_id == user.id)
        .order_by(Recipe.updated_at.desc())
    ).all()
    return [recipe_response(recipe) for recipe in recipes]


@app.post(
    "/v1/recipes", response_model=RecipeResponse, status_code=status.HTTP_201_CREATED
)
def create_recipe(
    payload: RecipeWrite,
    db: DbSession,
    user: CurrentUser,
    client: Annotated[OpenFoodFactsClient, Depends(get_open_food_facts_client)],
) -> RecipeResponse:
    products = resolve_recipe_products(db, client, payload.ingredients)
    recipe = Recipe(
        user_id=user.id, name=payload.name.strip(), servings=payload.servings
    )
    replace_recipe_ingredients(db, recipe, payload.ingredients, products)
    db.add(recipe)
    db.commit()
    db.refresh(recipe)
    return recipe_response(recipe)


@app.get("/v1/recipes/{recipe_id}", response_model=RecipeResponse)
def read_recipe(recipe_id: str, db: DbSession, user: CurrentUser) -> RecipeResponse:
    return recipe_response(get_owned_recipe(db, user.id, recipe_id))


@app.put("/v1/recipes/{recipe_id}", response_model=RecipeResponse)
def update_recipe(
    recipe_id: str,
    payload: RecipeWrite,
    db: DbSession,
    user: CurrentUser,
    client: Annotated[OpenFoodFactsClient, Depends(get_open_food_facts_client)],
) -> RecipeResponse:
    recipe = get_owned_recipe(db, user.id, recipe_id)
    products = resolve_recipe_products(db, client, payload.ingredients)
    recipe.name = payload.name.strip()
    recipe.servings = payload.servings
    replace_recipe_ingredients(db, recipe, payload.ingredients, products)
    db.commit()
    db.refresh(recipe)
    return recipe_response(recipe)


@app.post("/v1/recipes/{recipe_id}/portion", response_model=RecipePortionResponse)
def calculate_recipe_portion(
    recipe_id: str,
    payload: RecipePortionRequest,
    db: DbSession,
    user: CurrentUser,
) -> RecipePortionResponse:
    recipe = get_owned_recipe(db, user.id, recipe_id)
    nutrition = calculate_recipe_nutrition(recipe, payload.servings)
    return RecipePortionResponse(
        recipe_id=recipe.id,
        recipe_name=recipe.name,
        servings=payload.servings,
        confidence=recipe_confidence(recipe),
        **nutrition.model_dump(),
    )


@app.delete("/v1/recipes/{recipe_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_recipe(recipe_id: str, db: DbSession, user: CurrentUser) -> Response:
    recipe = get_owned_recipe(db, user.id, recipe_id)
    db.delete(recipe)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/v1/foods/barcode/{code}", response_model=ProductResponse)
def read_food_by_barcode(
    code: str,
    db: DbSession,
    _: CurrentUser,
    client: Annotated[OpenFoodFactsClient, Depends(get_open_food_facts_client)],
) -> ProductResponse:
    return get_product(db, client, code)


@app.get("/v1/foods/search", response_model=ProductSearchResponse)
def search_foods(
    db: DbSession,
    _: CurrentUser,
    client: Annotated[OpenFoodFactsClient, Depends(get_open_food_facts_client)],
    q: Annotated[str, Query(min_length=3, max_length=100)],
) -> ProductSearchResponse:
    products, cached = search_products(db, client, q)
    return ProductSearchResponse(query=q, products=products, cached=cached)


@app.post("/v1/foods/{code}/portion", response_model=PortionResponse)
def calculate_food_portion(
    code: str,
    payload: PortionRequest,
    db: DbSession,
    _: CurrentUser,
    client: Annotated[OpenFoodFactsClient, Depends(get_open_food_facts_client)],
) -> PortionResponse:
    product = get_product(db, client, code)
    factor = payload.grams / 100

    def scaled(value: float | None) -> float | None:
        return round(value * factor, 1) if value is not None else None

    return PortionResponse(
        code=product.code,
        product_name=product.product_name,
        grams=payload.grams,
        calories_estimated=scaled(product.calories_100g),
        protein_g=scaled(product.protein_100g),
        carbohydrates_g=scaled(product.carbohydrates_100g),
        fat_g=scaled(product.fat_100g),
        sodium_mg=scaled(product.sodium_mg_100g),
        calcium_mg=scaled(product.calcium_mg_100g),
        fiber_g=scaled(product.fiber_100g),
        confidence="medium" if product.data_quality == "complete" else "low",
    )
