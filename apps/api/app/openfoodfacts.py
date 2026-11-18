import math
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import ProductCache, ProductSearchCache
from .schemas import ProductResponse


FIELDS = "code,product_name,brands,quantity,image_front_small_url,nutrition_grades,nutriments,no_nutrition_data"


class OpenFoodFactsUnavailable(Exception):
    pass


class OpenFoodFactsClient:
    def __init__(self) -> None:
        settings = get_settings()
        self.base_url = settings.open_food_facts_url.rstrip("/")
        self.client = httpx.Client(
            headers={"User-Agent": settings.open_food_facts_user_agent},
            timeout=settings.open_food_facts_timeout_seconds,
            follow_redirects=True,
        )

    def product(self, code: str) -> dict[str, Any] | None:
        try:
            response = self.client.get(
                f"{self.base_url}/api/v3/product/{code}.json", params={"fields": FIELDS}
            )
            if response.status_code == 404:
                return None
            response.raise_for_status()
            data = response.json()
            return data.get("product") if isinstance(data, dict) else None
        except (httpx.HTTPError, ValueError) as exc:
            raise OpenFoodFactsUnavailable from exc

    def search(self, query: str, page_size: int = 10) -> list[dict[str, Any]]:
        try:
            response = self.client.get(
                f"{self.base_url}/cgi/search.pl",
                params={
                    "action": "process",
                    "search_terms": query,
                    "search_simple": 1,
                    "json": 1,
                    "page_size": page_size,
                    "fields": FIELDS,
                },
            )
            response.raise_for_status()
            data = response.json()
            return data.get("products", []) if isinstance(data, dict) else []
        except (httpx.HTTPError, ValueError) as exc:
            raise OpenFoodFactsUnavailable from exc


def get_open_food_facts_client() -> OpenFoodFactsClient:
    return OpenFoodFactsClient()


def normalize_barcode(code: str) -> str:
    normalized = re.sub(r"\D", "", code)
    if not 8 <= len(normalized) <= 14:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Code-barres invalide",
        )
    return normalized


def _number(value: Any) -> float | None:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return None
    result = float(value)
    return result if math.isfinite(result) and result >= 0 else None


def normalize_product(
    raw: dict[str, Any], fallback_code: str = ""
) -> ProductResponse | None:
    code = normalize_barcode(str(raw.get("code") or fallback_code))
    name = str(raw.get("product_name") or "").strip()
    if not name:
        name = "Produit sans nom"
    nutriments = (
        raw.get("nutriments") if isinstance(raw.get("nutriments"), dict) else {}
    )
    values = {
        "calories_100g": _number(nutriments.get("energy-kcal_100g")),
        "protein_100g": _number(nutriments.get("proteins_100g")),
        "carbohydrates_100g": _number(nutriments.get("carbohydrates_100g")),
        "fat_100g": _number(nutriments.get("fat_100g")),
        "fiber_100g": _number(nutriments.get("fiber_100g")),
    }
    sodium = _number(nutriments.get("sodium_100g"))
    values["sodium_mg_100g"] = sodium * 1000 if sodium is not None else None
    calcium = _number(nutriments.get("calcium_100g"))
    values["calcium_mg_100g"] = calcium * 1000 if calcium is not None else None
    required = [
        values["calories_100g"],
        values["protein_100g"],
        values["carbohydrates_100g"],
        values["fat_100g"],
    ]
    quality = (
        "complete"
        if all(value is not None for value in required)
        else ("partial" if any(value is not None for value in required) else "missing")
    )
    return ProductResponse(
        code=code,
        product_name=name[:500],
        brands=str(raw.get("brands") or "")[:500] or None,
        quantity=str(raw.get("quantity") or "")[:100] or None,
        image_url=str(raw.get("image_front_small_url") or "") or None,
        nutrition_grade=str(raw.get("nutrition_grades") or "")[:8] or None,
        data_quality=quality,
        **values,
    )


def cache_to_response(cache: ProductCache, stale: bool = False) -> ProductResponse:
    n = cache.nutriments or {}
    return ProductResponse(
        code=cache.code,
        product_name=cache.product_name,
        brands=cache.brands,
        quantity=cache.quantity,
        image_url=cache.image_url,
        nutrition_grade=cache.nutrition_grade,
        calories_100g=n.get("calories_100g"),
        protein_100g=n.get("protein_100g"),
        carbohydrates_100g=n.get("carbohydrates_100g"),
        fat_100g=n.get("fat_100g"),
        sodium_mg_100g=n.get("sodium_mg_100g"),
        calcium_mg_100g=n.get("calcium_mg_100g"),
        fiber_100g=n.get("fiber_100g"),
        data_quality=cache.data_quality,
        stale=stale,
    )


def save_product(db: Session, product: ProductResponse) -> ProductCache:
    settings = get_settings()
    cache = db.get(ProductCache, product.code) or ProductCache(
        code=product.code, expires_at=datetime.now(timezone.utc)
    )
    cache.product_name = product.product_name
    cache.brands = product.brands
    cache.quantity = product.quantity
    cache.image_url = product.image_url
    cache.nutrition_grade = product.nutrition_grade
    cache.nutriments = {
        "calories_100g": product.calories_100g,
        "protein_100g": product.protein_100g,
        "carbohydrates_100g": product.carbohydrates_100g,
        "fat_100g": product.fat_100g,
        "sodium_mg_100g": product.sodium_mg_100g,
        "calcium_mg_100g": product.calcium_mg_100g,
        "fiber_100g": product.fiber_100g,
    }
    cache.data_quality = product.data_quality
    cache.fetched_at = datetime.now(timezone.utc)
    cache.expires_at = cache.fetched_at + timedelta(hours=settings.product_cache_hours)
    db.add(cache)
    return cache


def get_product(db: Session, client: OpenFoodFactsClient, code: str) -> ProductResponse:
    normalized = normalize_barcode(code)
    cache = db.get(ProductCache, normalized)
    now = datetime.now(timezone.utc)
    if (
        cache
        and cache.expires_at.replace(tzinfo=cache.expires_at.tzinfo or timezone.utc)
        > now
    ):
        return cache_to_response(cache)
    try:
        raw = client.product(normalized)
    except OpenFoodFactsUnavailable:
        if cache:
            return cache_to_response(cache, stale=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Open Food Facts est temporairement indisponible",
        ) from None
    if raw is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Produit inconnu dans Open Food Facts",
        )
    product = normalize_product(raw, normalized)
    if product is None:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY, detail="Réponse produit invalide"
        )
    save_product(db, product)
    db.commit()
    return product


def search_products(
    db: Session, client: OpenFoodFactsClient, query: str
) -> tuple[list[ProductResponse], bool]:
    normalized_query = " ".join(query.lower().split())
    cached_search = db.get(ProductSearchCache, normalized_query)
    now = datetime.now(timezone.utc)
    if (
        cached_search
        and cached_search.expires_at.replace(
            tzinfo=cached_search.expires_at.tzinfo or timezone.utc
        )
        > now
    ):
        products = [
            cache_to_response(item)
            for code in cached_search.product_codes
            if (item := db.get(ProductCache, code))
        ]
        return products, True
    try:
        raw_products = client.search(query)
    except OpenFoodFactsUnavailable:
        local = db.scalars(
            select(ProductCache)
            .where(ProductCache.product_name.ilike(f"%{query}%"))
            .limit(10)
        ).all()
        if local:
            return [cache_to_response(item, stale=True) for item in local], True
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Recherche Open Food Facts temporairement indisponible",
        ) from None
    products = []
    for raw in raw_products:
        try:
            product = normalize_product(raw)
        except HTTPException:
            continue
        if product:
            save_product(db, product)
            products.append(product)
    settings = get_settings()
    search_cache = cached_search or ProductSearchCache(
        query=normalized_query, expires_at=now
    )
    search_cache.product_codes = [product.code for product in products]
    search_cache.fetched_at = now
    search_cache.expires_at = now + timedelta(minutes=settings.search_cache_minutes)
    db.add(search_cache)
    db.commit()
    return products, False
