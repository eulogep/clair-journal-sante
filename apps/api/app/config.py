import base64
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


API_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


class Settings(BaseSettings):
    app_env: str = "development"
    database_url: str = "sqlite:///./clair.db"
    token_secret: str = Field(
        default="development-secret-change-before-production", min_length=32
    )
    token_ttl_minutes: int = Field(default=60, ge=5, le=1440)
    allowed_origins: str = "http://localhost:8080"
    allowed_hosts: str = "localhost,127.0.0.1,testserver"
    trusted_proxy_ips: str = "127.0.0.1,::1"
    rate_limit_enabled: bool = True
    rate_limit_window_seconds: int = Field(default=60, ge=10, le=3600)
    auth_rate_limit: int = Field(default=10, ge=1, le=10000)
    public_share_rate_limit: int = Field(default=60, ge=1, le=10000)
    agent_rate_limit: int = Field(default=30, ge=1, le=10000)
    open_food_facts_url: str = "https://world.openfoodfacts.org"
    open_food_facts_user_agent: str = "Clair/0.1 (contact: admin@example.invalid)"
    open_food_facts_timeout_seconds: float = 8.0
    product_cache_hours: int = 168
    search_cache_minutes: int = 60
    openai_api_key: str | None = None
    openai_api_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-5.6"
    openai_timeout_seconds: float = 20.0
    deepseek_api_key: str | None = None
    deepseek_api_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-v4-pro"
    deepseek_timeout_seconds: float = 30.0
    agent_max_actions: int = 8
    public_web_url: str = "http://localhost:8080"
    onedrive_enabled: bool = False
    token_encryption_key: str | None = None
    microsoft_client_id: str | None = None
    microsoft_client_secret: str | None = None
    microsoft_tenant_id: str = "common"
    microsoft_redirect_uri: str = "http://localhost:8000/v1/cloud/onedrive/callback"
    microsoft_scopes: str = "offline_access Files.ReadWrite.AppFolder"
    microsoft_graph_url: str = "https://graph.microsoft.com/v1.0"
    microsoft_login_url: str = "https://login.microsoftonline.com"
    onedrive_timeout_seconds: float = 20.0
    progress_photo_max_input_bytes: int = 12_582_912
    progress_photo_max_output_bytes: int = 4_000_000
    progress_photo_max_dimension: int = 2048

    model_config = SettingsConfigDict(env_file=API_ENV_FILE, extra="ignore")

    @property
    def origins(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]

    @property
    def hosts(self) -> list[str]:
        return [host.strip() for host in self.allowed_hosts.split(",") if host.strip()]

    @property
    def trusted_proxies(self) -> set[str]:
        return {
            proxy.strip()
            for proxy in self.trusted_proxy_ips.split(",")
            if proxy.strip()
        }

    @model_validator(mode="after")
    def validate_production_settings(self) -> "Settings":
        if self.app_env != "production":
            return self
        errors: list[str] = []
        if self.token_secret == "development-secret-change-before-production":
            errors.append("TOKEN_SECRET doit être remplacé")
        if urlsplit(self.public_web_url).scheme != "https":
            errors.append("PUBLIC_WEB_URL doit utiliser HTTPS")
        if not self.origins or any(
            urlsplit(origin).scheme != "https" for origin in self.origins
        ):
            errors.append("ALLOWED_ORIGINS doit contenir uniquement des origines HTTPS")
        if not self.hosts or "*" in self.hosts:
            errors.append("ALLOWED_HOSTS doit être une liste explicite")
        if self.onedrive_enabled and not all(
            (
                self.token_encryption_key,
                self.microsoft_client_id,
                self.microsoft_client_secret,
            )
        ):
            errors.append("La configuration OneDrive est incomplète")
        if self.onedrive_enabled and self.token_encryption_key:
            try:
                encryption_key = base64.urlsafe_b64decode(
                    self.token_encryption_key
                    + "=" * (-len(self.token_encryption_key) % 4)
                )
            except Exception:
                encryption_key = b""
            if len(encryption_key) != 32:
                errors.append("TOKEN_ENCRYPTION_KEY doit contenir 32 octets")
        if self.onedrive_enabled and urlsplit(self.microsoft_redirect_uri).scheme != "https":
            errors.append("MICROSOFT_REDIRECT_URI doit utiliser HTTPS")
        if errors:
            raise ValueError("Configuration de production invalide : " + "; ".join(errors))
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
