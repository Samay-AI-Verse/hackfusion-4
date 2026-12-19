FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /workspace
RUN pip install --upgrade pip && \
    pip install --index-url https://download.pytorch.org/whl/cpu torch

COPY samadhan-setu/ai-core /workspace/samadhan-setu/ai-core
COPY Data /workspace/Data

RUN pip install -e /workspace/samadhan-setu/ai-core && \
    pip install "fastapi>=0.115.0" "uvicorn[standard]>=0.32.0"

WORKDIR /workspace/samadhan-setu/ai-core
EXPOSE 8001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
