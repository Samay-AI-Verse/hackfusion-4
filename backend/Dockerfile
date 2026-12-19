FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

RUN pip install --upgrade pip && \
    pip install --index-url https://download.pytorch.org/whl/cpu torch

COPY samadhan-setu/ai-core /workspace/samadhan-setu/ai-core
COPY samadhan-setu/backend /workspace/samadhan-setu/backend
COPY samadhan-setu/database /workspace/samadhan-setu/database
COPY Data /workspace/Data

RUN pip install -e /workspace/samadhan-setu/ai-core && \
    pip install -e /workspace/samadhan-setu/backend

ENV PYTHONPATH=/workspace:/workspace/samadhan-setu:/workspace/samadhan-setu/backend:/workspace/samadhan-setu/ai-core
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
