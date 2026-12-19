$ErrorActionPreference = "Stop"

$Root = "D:\My Project\Hackfusion 4"
$Pytest = Join-Path $Root "samadhan-setu\ai-core\.venv\Scripts\pytest.exe"
$Python = Join-Path $Root "samadhan-setu\ai-core\.venv\Scripts\python.exe"

Write-Host "[1/5] Running ai-core + backend pytest suite..."
$env:PYTHONPATH = "$Root;$Root\samadhan-setu;$Root\samadhan-setu\ai-core;$Root\samadhan-setu\backend"
& $Pytest "$Root\samadhan-setu\ai-core\tests" "$Root\samadhan-setu\backend\tests" -v
if ($LASTEXITCODE -ne 0) { throw "Python pytest suite failed" }

Write-Host "[2/5] Running unseen multilingual evaluation..."
$env:PYTHONPATH = "$Root;$Root\samadhan-setu\ai-core"
& $Python "$Root\Data\eval\run_eval.py"
if ($LASTEXITCODE -ne 0) { throw "Eval script failed" }

Write-Host "[3/5] Typechecking & building Next.js web-dashboard..."
npm --prefix "$Root\samadhan-setu\web-dashboard" run typecheck
if ($LASTEXITCODE -ne 0) { throw "web-dashboard typecheck failed" }
npm --prefix "$Root\samadhan-setu\web-dashboard" run build
if ($LASTEXITCODE -ne 0) { throw "web-dashboard build failed" }

Write-Host "[4/5] Analyzing & testing Flutter samadhan-mobile..."
Push-Location "$Root\samadhan-mobile"
try {
    flutter analyze
    if ($LASTEXITCODE -ne 0) { throw "flutter analyze failed" }
    flutter test
    if ($LASTEXITCODE -ne 0) { throw "flutter test failed" }
} finally {
    Pop-Location
}

Write-Host "[5/5] All automated checks passed cleanly!"
