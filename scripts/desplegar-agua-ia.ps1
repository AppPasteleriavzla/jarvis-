# Despliega la Edge Function agua-ia en Supabase.
#
# Requisitos:
#   - Supabase CLI instalado (ya está en este equipo: supabase 2.122.0)
#   - Un Personal Access Token de Supabase en $env:SUPABASE_ACCESS_TOKEN
#
# Uso:
#   $env:SUPABASE_ACCESS_TOKEN = "sbp_..."
#   powershell -ExecutionPolicy Bypass -File scripts/desplegar-agua-ia.ps1
#
# El secreto `agua-ia` con la API key de Groq se configura UNA VEZ en:
#   Supabase Dashboard -> Project Settings -> Edge Functions -> Secrets
# o por CLI:
#   supabase secrets set agua-ia=GTS... --project-ref wzixsohxprcobfsmiksf

param(
  [string]$ProjectRef = "wzixsohxprcobfsmiksf",
  [switch]$SinProbar
)

$ErrorActionPreference = "Stop"
$Raiz = Split-Path -Parent $PSScriptRoot
Set-Location $Raiz

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  Desplegar Edge Function agua-ia" -ForegroundColor Cyan
Write-Host "  Proyecto: $ProjectRef" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan

if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] No se encontró el CLI de Supabase." -ForegroundColor Red
  Write-Host "Instálalo con: npm install -g supabase"
  exit 1
}

if (-not $env:SUPABASE_ACCESS_TOKEN) {
  Write-Host ""
  Write-Host "[FALTA EL TOKEN]" -ForegroundColor Yellow
  Write-Host "No hay SUPABASE_ACCESS_TOKEN en esta sesión."
  Write-Host ""
  Write-Host "Opción A (CLI):"
  Write-Host "  1. Entra a https://supabase.com/dashboard/account/tokens"
  Write-Host "  2. Genera un token y ejecuta:"
  Write-Host '     $env:SUPABASE_ACCESS_TOKEN = "sbp_..."'
  Write-Host "  3. Vuelve a ejecutar este script."
  Write-Host ""
  Write-Host "Opción B (Dashboard, sin token):"
  Write-Host "  1. https://supabase.com/dashboard/project/$ProjectRef/functions"
  Write-Host "  2. Deploy a new function -> nombre: agua-ia"
  Write-Host "  3. Pega el contenido de docs/agua-ia-single.ts y pulsa Deploy."
  Write-Host ""
  exit 1
}

Write-Host ""
Write-Host "[1/3] Desplegando funcion (bundle remoto, sin Docker)..." -ForegroundColor Cyan
supabase functions deploy agua-ia --project-ref $ProjectRef --use-api
if ($LASTEXITCODE -ne 0) {
  Write-Host "[ERROR] El deploy falló. Revisa el token y el proyecto." -ForegroundColor Red
  exit $LASTEXITCODE
}

Write-Host ""
Write-Host "[2/3] Revisando secretos (solo nombres, nunca valores)..." -ForegroundColor Cyan
$Lista = (supabase secrets list --project-ref $ProjectRef 2>&1 | Out-String)
if ($Lista -match "agua-ia" -or $Lista -match "AGUA_IA") {
  Write-Host "  OK: existe el secreto agua-ia / AGUA_IA." -ForegroundColor Green
} else {
  Write-Host "  AVISO: no aparece agua-ia ni AGUA_IA en los secretos." -ForegroundColor Yellow
  Write-Host "  Configúralo en el dashboard o con:"
  Write-Host "    supabase secrets set agua-ia=TU_CLAVE_GROQ --project-ref $ProjectRef"
}

Write-Host ""
if ($SinProbar) {
  Write-Host "Deploy terminado. Prueba manual: node scripts/probar-agua-ia.mjs" -ForegroundColor Green
  exit 0
}

Write-Host "[3/3] Probando la funcion desplegada (health + ping a Groq + chat)..." -ForegroundColor Cyan
node scripts/probar-agua-ia.mjs
if ($LASTEXITCODE -ne 0) {
  Write-Host ""
  Write-Host "[AVISO] La funcion se desplegó, pero la prueba no pasó." -ForegroundColor Yellow
  Write-Host "Revisa el secreto agua-ia y los logs:"
  Write-Host "  https://supabase.com/dashboard/project/$ProjectRef/functions/agua-ia/logs"
  exit $LASTEXITCODE
}

Write-Host ""
Write-Host "Listo: agua-ia desplegada y respondiendo." -ForegroundColor Green
