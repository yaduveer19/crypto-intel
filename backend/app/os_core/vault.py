"""OS Keyring Vault with encrypted Fernet file fallback.

Security invariants:
- Never hardcode API keys or secrets.
- Never return raw secret values from public status endpoints.
- Primary store: OS Keyring (service="yaduveer_quant_os").
- Fallback store: Fernet-encrypted backend/.vault.enc (gitignored).
"""

from __future__ import annotations

import json
import logging
import os
import threading
from pathlib import Path
from typing import Any

from app.os_core.config import (
    KEYRING_SERVICE,
    VAULT_ENV_FALLBACKS,
    VAULT_FALLBACK_FILE,
    VAULT_KEYS,
    VAULT_KEY_FILE,
    VAULT_NON_SECRET_KEYS,
)

logger = logging.getLogger("os_core.vault")

VALID_DELTA_ENVS = frozenset({"india", "global", "testnet"})


def _mask_secret(value: str, is_non_secret: bool = False) -> str:
    """Mask sensitive values so raw secrets never leave the backend."""
    v = value.strip()
    if not v:
        return ""
    if is_non_secret:
        if len(v) <= 24:
            return v
        return f"{v[:14]}...{v[-6:]}"
    if len(v) <= 6:
        return "••••"
    return f"••••{v[-4:]}"


class SecretVault:
    """Thread-safe secret store backed by OS keyring with Fernet fallback."""

    def __init__(
        self,
        service_name: str = KEYRING_SERVICE,
        fallback_file: Path = VAULT_FALLBACK_FILE,
        key_file: Path = VAULT_KEY_FILE,
    ) -> None:
        self.service_name = service_name
        self.fallback_file = Path(fallback_file)
        self.key_file = Path(key_file)
        self._lock = threading.Lock()
        self._keyring_mod = self._import_keyring()

    @staticmethod
    def _import_keyring() -> Any:
        try:
            import keyring

            # Verify backend is usable without crashing on headless Linux/etc.
            _ = keyring.get_keyring()
            return keyring
        except Exception as exc:
            logger.warning(f"[vault] keyring unavailable, using encrypted file fallback: {exc}")
            return None

    def _get_or_create_fernet(self) -> Any:
        from cryptography.fernet import Fernet

        key_bytes: bytes | None = None
        if self._keyring_mod is not None:
            try:
                stored = self._keyring_mod.get_password(self.service_name, "__fernet_master_key__")
                if stored:
                    key_bytes = stored.encode("utf-8")
            except Exception:
                pass

        if key_bytes is None and self.key_file.exists():
            key_bytes = self.key_file.read_bytes().strip()

        if key_bytes is None:
            key_bytes = Fernet.generate_key()
            stored_in_kr = False
            if self._keyring_mod is not None:
                try:
                    self._keyring_mod.set_password(
                        self.service_name, "__fernet_master_key__", key_bytes.decode("utf-8")
                    )
                    stored_in_kr = True
                except Exception:
                    pass
            if not stored_in_kr:
                self.key_file.parent.mkdir(parents=True, exist_ok=True)
                self.key_file.write_bytes(key_bytes)
                try:
                    os.chmod(self.key_file, 0o600)
                except OSError:
                    pass

        return Fernet(key_bytes)

    def _read_fallback_dict(self) -> dict[str, str]:
        if not self.fallback_file.exists():
            return {}
        try:
            f = self._get_or_create_fernet()
            raw = f.decrypt(self.fallback_file.read_bytes())
            data = json.loads(raw.decode("utf-8"))
            if isinstance(data, dict):
                return {str(k): str(v) for k, v in data.items()}
        except Exception as exc:
            logger.warning(f"[vault] failed to decrypt fallback file: {exc}")
        return {}

    def _write_fallback_dict(self, data: dict[str, str]) -> None:
        self.fallback_file.parent.mkdir(parents=True, exist_ok=True)
        f = self._get_or_create_fernet()
        enc = f.encrypt(json.dumps(data, separators=(",", ":")).encode("utf-8"))
        self.fallback_file.write_bytes(enc)
        try:
            os.chmod(self.fallback_file, 0o600)
        except OSError:
            pass

    def _lookup_with_source(self, key: str) -> tuple[str | None, str]:
        """Internal lookup returning (value, source)."""
        if key not in VAULT_KEYS:
            return None, "unset"

        if self._keyring_mod is not None:
            try:
                val = self._keyring_mod.get_password(self.service_name, key)
                if val:
                    return val.strip(), "keyring"
            except Exception:
                pass

        fb = self._read_fallback_dict()
        if fb.get(key):
            return fb[key].strip(), "vault_file"

        env_name = VAULT_ENV_FALLBACKS.get(key)
        if env_name:
            env_val = os.getenv(env_name, "").strip()
            if env_val:
                return env_val, "env"

        return None, "unset"

    def get_secret(self, key: str) -> str | None:
        """Internal backend accessor for raw secret value. Never expose via API."""
        with self._lock:
            val, _ = self._lookup_with_source(key)
            return val

    def set_secrets(self, values: dict[str, Any]) -> dict[str, Any]:
        """Save non-empty allowed values to OS keyring with encrypted fallback."""
        saved_keys: list[str] = []
        errors: dict[str, str] = {}
        used_fallback = False

        with self._lock:
            fb_cache: dict[str, str] | None = None
            fb_dirty = False

            for k, raw_v in (values or {}).items():
                key = str(k).strip()
                if key not in VAULT_KEYS:
                    continue
                if raw_v is None:
                    continue
                val = str(raw_v).strip()
                if not val:
                    continue
                if key == "delta_env":
                    val = val.lower()
                    if val not in VALID_DELTA_ENVS:
                        errors[key] = f"invalid delta_env: {val}"
                        continue

                stored = False
                if self._keyring_mod is not None:
                    try:
                        self._keyring_mod.set_password(self.service_name, key, val)
                        stored = True
                        saved_keys.append(key)
                    except Exception as exc:
                        logger.warning(f"[vault] keyring set failed for {key}, using fallback: {exc}")

                if not stored:
                    if fb_cache is None:
                        fb_cache = self._read_fallback_dict()
                    fb_cache[key] = val
                    fb_dirty = True
                    used_fallback = True
                    saved_keys.append(key)

            if fb_dirty and fb_cache is not None:
                try:
                    self._write_fallback_dict(fb_cache)
                except Exception as exc:
                    errors["_vault_file"] = str(exc)

        status = self.get_status()
        status["saved_keys"] = saved_keys
        status["used_fallback_file"] = used_fallback
        if errors:
            status["errors"] = errors
        return status

    def delete_secret(self, key: str) -> dict[str, Any]:
        """Remove a key cleanly from keyring and encrypted fallback file."""
        k = str(key).strip()
        if k not in VAULT_KEYS:
            raise KeyError(f"Unknown vault key: {k}")

        removed = False
        with self._lock:
            if self._keyring_mod is not None:
                try:
                    existing = self._keyring_mod.get_password(self.service_name, k)
                    if existing is not None:
                        self._keyring_mod.delete_password(self.service_name, k)
                        removed = True
                except Exception:
                    pass

            if self.fallback_file.exists():
                fb = self._read_fallback_dict()
                if k in fb:
                    fb.pop(k, None)
                    self._write_fallback_dict(fb)
                    removed = True

        status = self.get_status()
        status["deleted_key"] = k
        status["removed"] = removed
        return status

    def get_status(self) -> dict[str, Any]:
        """Return strictly masked status for every vault key (never raw secrets)."""
        keys_status: dict[str, dict[str, Any]] = {}
        with self._lock:
            for key in VAULT_KEYS:
                val, source = self._lookup_with_source(key)
                is_non_secret = key in VAULT_NON_SECRET_KEYS
                configured = bool(val)
                keys_status[key] = {
                    "configured": configured,
                    "masked": _mask_secret(val, is_non_secret=is_non_secret) if val else "",
                    "source": source,
                }
        return {
            "service": self.service_name,
            "keyring_available": self._keyring_mod is not None,
            "fallback_file_present": self.fallback_file.exists(),
            "fallback_file_warning": "backend/.vault.enc is gitignored — never commit it or .vault.key.",
            "keys": keys_status,
        }


vault = SecretVault()
