$ErrorActionPreference = "Stop"

$OpenApiUrl = "http://localhost:8000/api/v1/openapi.json"
$OutFile = "samadhan-setu/web-dashboard/src/types/api.generated.ts"

Write-Host "Generating TypeScript contracts from $OpenApiUrl -> $OutFile"
npx openapi-typescript $OpenApiUrl -o $OutFile
Write-Host "Generated $OutFile successfully."
