from collections.abc import Iterable

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import ProductCache, Recipe, RecipeIngredient
from .openfoodfacts import OpenFoodFactsClient, get_product
from .schemas import (
    RecipeIngredientRequest,
    RecipeIngredientResponse,
    RecipeNutrition,
    RecipeResponse,
)


NUTRIENT_KEYS = {
    "calories_estimated": "calories_100g",
    "protein_g": "protein_100g",
    "carbohydrates_g": "carbohydrates_100g",
    "fat_g": "fat_100g",
    "sodium_mg": "sodium_mg_100g",
    "calcium_mg": "calcium_mg_100g",
    "fiber_g": "fiber_100g",
}


def get_owned_recipe(db: Session, user_id: str, recipe_id: str) -> Recipe:
    recipe = db.scalar(
        select(Recipe).where(Recipe.id == recipe_id, Recipe.user_id == user_id)
    )
    if recipe is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Recette introuvable"
        )
    return recipe


def resolve_recipe_products(
    db: Session,
    client: OpenFoodFactsClient,
    ingredients: Iterable[RecipeIngredientRequest],
) -> dict[str, ProductCache]:
    products: dict[str, ProductCache] = {}
    for ingredient in ingredients:
        product = get_product(db, client, ingredient.product_code)
        cached = db.get(ProductCache, product.code)
        if cached is None:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Produit non disponible pour la recette",
            )
        products[product.code] = cached
    return products


def replace_recipe_ingredients(
    db: Session,
    recipe: Recipe,
    ingredients: list[RecipeIngredientRequest],
    products: dict[str, ProductCache],
) -> None:
    recipe.ingredients.clear()
    if recipe.id is not None:
        db.flush()
    for ingredient in ingredients:
        recipe.ingredients.append(
            RecipeIngredient(
                product_code=ingredient.product_code,
                grams=ingredient.grams,
                product=products[ingredient.product_code],
            )
        )


def calculate_recipe_nutrition(
    recipe: Recipe, serving_multiplier: float | None = None
) -> RecipeNutrition:
    multiplier = (
        serving_multiplier / recipe.servings if serving_multiplier is not None else 1.0
    )
    values: dict[str, float | None] = {}
    for response_key, nutrient_key in NUTRIENT_KEYS.items():
        nutrient_values = [
            ingredient.product.nutriments.get(nutrient_key)
            for ingredient in recipe.ingredients
        ]
        if any(value is None for value in nutrient_values):
            values[response_key] = None
            continue
        total = sum(
            float(value) * ingredient.grams / 100
            for value, ingredient in zip(
                nutrient_values, recipe.ingredients, strict=True
            )
        )
        values[response_key] = round(total * multiplier, 1)
    return RecipeNutrition(**values)


def recipe_confidence(recipe: Recipe) -> str:
    required = ("calories_100g", "protein_100g", "carbohydrates_100g", "fat_100g")
    complete = all(
        all(ingredient.product.nutriments.get(key) is not None for key in required)
        for ingredient in recipe.ingredients
    )
    return "medium" if complete else "low"


def recipe_response(recipe: Recipe) -> RecipeResponse:
    total = calculate_recipe_nutrition(recipe)
    per_serving_values = {
        key: round(value / recipe.servings, 1) if value is not None else None
        for key, value in total.model_dump().items()
    }
    return RecipeResponse(
        id=recipe.id,
        name=recipe.name,
        servings=recipe.servings,
        ingredients=[
            RecipeIngredientResponse(
                product_code=ingredient.product_code,
                product_name=ingredient.product.product_name,
                brands=ingredient.product.brands,
                grams=ingredient.grams,
            )
            for ingredient in recipe.ingredients
        ],
        nutrition_total=total,
        nutrition_per_serving=RecipeNutrition(**per_serving_values),
        confidence=recipe_confidence(recipe),
        created_at=recipe.created_at,
        updated_at=recipe.updated_at,
    )
