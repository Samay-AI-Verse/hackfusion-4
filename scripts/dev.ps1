$ErrorActionPreference = "Stop"

Write-Host "Starting SamadhanSetu full stack (postgres + backend + web-dashboard)..."
docker compose -f samadhan-setu/infrastructure/docker-compose.yml up -d --build postgres backend web-dashboard
Write-Host "Web Dashboard: http://localhost:3000 | FastAPI Swagger: http://localhost:8000/docs"
