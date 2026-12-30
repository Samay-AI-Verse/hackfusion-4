FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/app/.cache/huggingface \
    HF_HUB_DISABLE_XET=1 \
    HF_HUB_DISABLE_SYMLINKS_WARNING=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install CPU-only PyTorch first to keep image size small
RUN pip install --upgrade pip && \
    pip install --index-url https://download.pytorch.org/whl/cpu torch

# Copy monorepo packages from GitHub repo root
COPY ai-core /app/ai-core
COPY backend /app/backend
COPY database /app/database

RUN pip install -e /app/ai-core && \
    pip install -e /app/backend

WORKDIR /app/backend
ENV PYTHONPATH=/app:/app/backend:/app/ai-core

EXPOSE 8000

CMD ["sh", "-c", "alembic -c /app/database/alembic.ini upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
