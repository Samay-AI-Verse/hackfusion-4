$ErrorActionPreference = "Stop"

$ComposeFile = "samadhan-setu/infrastructure/docker-compose.yml"

Write-Host "[1/4] Starting PostgreSQL 16 + pgvector..."
docker compose -f $ComposeFile up -d postgres

Write-Host "[2/4] Waiting for Postgres healthcheck..."
for ($i = 0; $i -lt 24; $i++) {
    $status = docker inspect -f "{{.State.Health.Status}}" samadhan-postgres 2>$null
    if ($status -eq "healthy") { break }
    Start-Sleep -Seconds 2
}
if ($status -ne "healthy") {
    throw "samadhan-postgres failed to become healthy (status=$status)"
}

Write-Host "[3/4] Running Alembic migrations..."
docker compose -f $ComposeFile --profile tools run --rm ai-runner `
    alembic -c samadhan-setu/database/alembic.ini upgrade head
if ($LASTEXITCODE -ne 0) { throw "Alembic migration failed with exit code $LASTEXITCODE" }

Write-Host "[4/4] Seeding CSVs, 800 pgvector embeddings, and demo accounts..."
docker compose -f $ComposeFile --profile tools run --rm ai-runner `
    python -m database.seeds.run_seed
if ($LASTEXITCODE -ne 0) { throw "Database seeding failed with exit code $LASTEXITCODE" }

Write-Host "Database initialization complete."
