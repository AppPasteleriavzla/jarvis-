@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0"
echo ============================================
echo   SUBIR CAMBIOS Y ACTUALIZAR EN GITHUB
echo   Carpeta: %CD%
echo ============================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Git no esta instalado o no esta en el PATH.
    echo Descargalo desde: https://git-scm.com/download/win
    pause
    exit /b 1
)

if not exist ".git" (
    echo [AVISO] Esta carpeta aun no esta conectada a un repositorio Git.
    set /p INIT_RESP="Deseas inicializar Git aqui ahora? (S/N): "
    if /i not "!INIT_RESP!"=="S" (
        echo Operacion cancelada.
        pause
        exit /b 0
    )
    git init -b main
    if errorlevel 1 (
        git init
        git branch -M main
    )
)

for /f "delims=" %%u in ('git config user.name 2^>nul') do set "GIT_USER=%%u"
if "!GIT_USER!"=="" (
    set /p GIT_USER="Tu nombre para Git (ej. Salome): "
    if not "!GIT_USER!"=="" git config user.name "!GIT_USER!"
)

for /f "delims=" %%e in ('git config user.email 2^>nul') do set "GIT_EMAIL=%%e"
if "!GIT_EMAIL!"=="" (
    set /p GIT_EMAIL="Tu correo de GitHub: "
    if not "!GIT_EMAIL!"=="" git config user.email "!GIT_EMAIL!"
)

set "ORIGIN_URL="
for /f "delims=" %%r in ('git remote get-url origin 2^>nul') do set "ORIGIN_URL=%%r"
if "!ORIGIN_URL!"=="" (
    set "ORIGIN_URL=https://github.com/AppPasteleriavzla/jarvis-.git"
    set /p INPUT_URL="URL del repo (Enter para !ORIGIN_URL!): "
    if not "!INPUT_URL!"=="" set "ORIGIN_URL=!INPUT_URL!"
    git remote add origin "!ORIGIN_URL!"
    if errorlevel 1 (
        echo [ERROR] No se pudo agregar el remoto origin.
        pause
        exit /b 1
    )
)

set "BRANCH="
for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD 2^>nul') do set "BRANCH=%%b"
if "!BRANCH!"=="" set "BRANCH=main"
if "!BRANCH!"=="HEAD" set "BRANCH=main"

if exist "AguaPanel (9).html" (
    copy /Y "AguaPanel (9).html" "index.html" >nul
)

where gh >nul 2>&1
if not errorlevel 1 (
    call :config_gh_helper
    gh auth switch -u AppPasteleriavzla >nul 2>&1
    if errorlevel 1 (
        echo.
        echo [SESION GITHUB] No hay sesion guardada para AppPasteleriavzla.
        echo Se abrira tu navegador para iniciar sesion con AppPasteleriavzla...
        echo.
        gh auth login -h github.com -p https -s workflow -w
        if errorlevel 1 (
            echo [ERROR] No se completo el inicio de sesion en el navegador.
            pause
            exit /b 1
        )
    )
)

echo.
echo Remoto: !ORIGIN_URL!
echo Rama:   !BRANCH!
echo.
echo Archivos modificados o nuevos:
git status -s
echo.

set /p MSG="Mensaje del commit (Enter para usar fecha/hora automatica): "
if "!MSG!"=="" (
    for /f "delims=" %%t in ('powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'"') do set "MSG=Actualizacion %%t"
)

echo.
echo [1/4] Agregando archivos...
git add -A
if errorlevel 1 (
    echo [ERROR] Fallo git add.
    pause
    exit /b 1
)

git diff --cached --quiet
if errorlevel 1 (
    echo [2/4] Guardando commit: "!MSG!"
    git commit -m "!MSG!"
    if errorlevel 1 (
        echo [ERROR] No se pudo crear el commit.
        pause
        exit /b 1
    )
) else (
    echo [2/4] No hay cambios nuevos locales para commitear.
)

echo [3/4] Sincronizando con GitHub (pull --rebase si existe la rama)...
git ls-remote --exit-code --heads origin "!BRANCH!" >nul 2>&1
if not errorlevel 1 (
    git pull --rebase origin "!BRANCH!"
    if errorlevel 1 (
        echo [ERROR] Hubo un conflicto al traer cambios de GitHub.
        echo Resuelve los conflictos o ejecuta: git rebase --abort
        pause
        exit /b 1
    )
)

echo [4/4] Subiendo cambios a GitHub (push)...
git push -u origin "!BRANCH!"
if errorlevel 1 (
    where gh >nul 2>&1
    if not errorlevel 1 (
        echo.
        echo [AVISO] Si falto permiso 'workflow' o elegiste otra cuenta, vuelve a autenticar en el navegador:
        set /p REAUTH="Abrir navegador para iniciar sesion en GitHub ahora? (S/N): "
        if /i "!REAUTH!"=="S" (
            gh auth login -h github.com -p https -s workflow -w
            if not errorlevel 1 (
                git push -u origin "!BRANCH!"
                if not errorlevel 1 goto :push_ok
            )
        )
    )
    echo.
    echo [ERROR] No se pudo subir a GitHub.
    pause
    exit /b 1
)

:push_ok
echo.
echo ============================================
echo   LISTO: Cambios subidos a GitHub (!BRANCH!)
echo ============================================
pause
exit /b 0

:config_gh_helper
setlocal disabledelayedexpansion
git config --local --unset-all credential.helper >nul 2>&1
git config --local --add credential.helper ""
git config --local --add credential.helper "!gh auth git-credential"
endlocal
exit /b 0
