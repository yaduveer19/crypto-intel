import os
from pydantic_settings import BaseSettings
from typing import Optional


class Settings(BaseSettings):
    # LLM (strictly from environment — never hardcode secrets)
    llm_api_key: Optional[str] = os.getenv("LLM_API_KEY") or os.getenv("OPENROUTER_API_KEY") or None
    llm_api_base: str = "https://apihub.agnes-ai.com/v1"
    llm_model: str = "agnes-3.0-flash"

    # Security / CORS
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    jwt_secret: Optional[str] = None

    # Database
    database_url: str = "postgresql://cryptouser:cryptopass@postgres:5432/cryptodb"
    database_url_async: Optional[str] = None

    # Redis
    redis_url: str = "redis://redis:6379/0"

    # APIs
    cryptopanic_api_key: Optional[str] = None
    newsapi_key: Optional[str] = None
    whalealert_api_key: Optional[str] = None
    fred_api_key: Optional[str] = None

    # Telegram
    telegram_bot_token: Optional[str] = None
    telegram_chat_id: Optional[str] = None

    # Symbols
    symbols: list = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in (self.cors_origins or "").split(",") if o.strip()]
        return origins or ["http://localhost:3000", "http://127.0.0.1:3000"]

    @property
    def async_database_url(self) -> str:
        if self.database_url_async:
            return self.database_url_async
        return self.database_url.replace("postgresql://", "postgresql+asyncpg://", 1)

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


settings = Settings()
