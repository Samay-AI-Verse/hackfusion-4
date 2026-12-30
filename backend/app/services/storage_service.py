"""Unified object storage service supporting Cloudflare R2 with automatic local fallback."""

from __future__ import annotations

import logging
import os
import uuid
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


def _r2_account_id() -> str:
    return (os.getenv("R2_ACCOUNT_ID") or os.getenv("CLOUDFLARE_ACCOUNT_ID") or "").strip()


def _r2_endpoint_url() -> str:
    explicit = os.getenv("R2_ENDPOINT", "").strip()
    if explicit:
        return explicit.rstrip("/")
    account_id = _r2_account_id()
    return f"https://{account_id}.r2.cloudflarestorage.com" if account_id else ""


def is_r2_configured() -> bool:
    return bool(
        _r2_endpoint_url()
        and os.getenv("R2_ACCESS_KEY_ID", "").strip()
        and os.getenv("R2_SECRET_ACCESS_KEY", "").strip()
        and os.getenv("R2_BUCKET_NAME", "").strip()
    )


def _get_r2_client():
    import boto3  # type: ignore[import-not-found]

    return boto3.client(
        "s3",
        endpoint_url=_r2_endpoint_url(),
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name="auto",
    )


def save_evidence_bytes(
    *,
    data: bytes,
    filename: str,
    content_type: str,
    local_upload_dir: str,
    prefix: str = "evidence",
) -> dict[str, Any]:
    """Upload to Cloudflare R2 when configured; otherwise persist safely to local upload_dir."""
    ext = Path(filename or "photo.jpg").suffix.lower() or ".jpg"
    object_key = f"{prefix}/{uuid.uuid4().hex}{ext}"

    if is_r2_configured():
        try:
            bucket = os.environ["R2_BUCKET_NAME"].strip()
            client = _get_r2_client()
            client.put_object(
                Bucket=bucket,
                Key=object_key,
                Body=data,
                ContentType=content_type or "image/jpeg",
            )
            public_base = os.getenv("R2_PUBLIC_BASE_URL", "").strip().rstrip("/")
            url = f"{public_base}/{object_key}" if public_base else f"r2://{bucket}/{object_key}"
            return {"backend": "cloudflare_r2", "storage_key": object_key, "url": url}
        except Exception as exc:
            logger.warning("Cloudflare R2 upload failed, falling back to local disk: %s", exc)

    dest = Path(local_upload_dir) / object_key
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    return {"backend": "local", "storage_key": str(dest), "url": None}


def read_evidence_bytes(storage_path: str) -> bytes | None:
    """Read image bytes from Cloudflare R2 (`r2://bucket/key`) or local disk."""
    if not storage_path:
        return None
    if storage_path.startswith("r2://"):
        if not is_r2_configured():
            return None
        rest = storage_path[len("r2://") :]
        bucket, sep, key = rest.partition("/")
        if not sep or not bucket or not key:
            return None
        try:
            client = _get_r2_client()
            obj = client.get_object(Bucket=bucket, Key=key)
            return obj["Body"].read()
        except Exception as exc:
            logger.warning("Cloudflare R2 get_object failed for %s: %s", storage_path, exc)
            return None
    path = Path(storage_path)
    if path.exists():
        return path.read_bytes()
    return None


def get_storage_status() -> dict[str, Any]:
    return {
        "provider": "cloudflare_r2" if is_r2_configured() else "local_fallback",
        "r2_configured": is_r2_configured(),
        "required_env_vars": [
            "R2_ACCOUNT_ID",
            "R2_ACCESS_KEY_ID",
            "R2_SECRET_ACCESS_KEY",
            "R2_BUCKET_NAME",
            "R2_PUBLIC_BASE_URL (optional)",
        ],
    }
