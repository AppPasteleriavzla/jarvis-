@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0"
set "NO_PAUSE=0"
set "MSG="
for %%A in (%*) do (
    if /i "%%~A"=="--no-pause" (
        set "NO_PAUSE=1"
    ) else if "!MSG!"=="" (
        set "MSG=%%~A"
    )
)

set "APP_REPO_URL=https://github.com/AppPasteleriavzla/App.git"
set "APP_BRANCH=main"

echo ============================================
echo   SUBIR CAMBIOS Y ACTUALIZAR EN GITHUB
echo   Carpeta: %CD%
echo ============================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Git no esta instalado o no esta en el PATH.
    echo Descargalo desde: https://git-scm.com/download/win
    if "!NO_PAUSE!"=="0" pause
    exit /b 1
)

if not exist ".git" (
    echo [AVISO] Esta carpeta aun no esta conectada a un repositorio Git.
    set /p INIT_RESP="Deseas inicializar Git aqui ahora? (S/N): "
    if /i not "!INIT_RESP!"=="S" (
        echo Operacion cancelada.
        if "!NO_PAUSE!"=="0" pause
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
        if "!NO_PAUSE!"=="0" pause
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
            if "!NO_PAUSE!"=="0" pause
            exit /b 1
        )
    )
)

echo.
echo Remoto local: !ORIGIN_URL!
echo Remoto App:   !APP_REPO_URL!
echo Rama:         !BRANCH!
echo.
echo Archivos modificados o nuevos:
git status -s
echo.

if "!MSG!"=="" (
    if "!NO_PAUSE!"=="0" (
        set /p MSG="Mensaje del commit (Enter para usar fecha/hora automatica): "
    )
)
if "!MSG!"=="" (
    for /f "delims=" %%t in ('powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'"') do set "MSG=Actualizacion %%t"
)

echo.
echo [1/5] Agregando archivos...
git add -A
if errorlevel 1 (
    echo [ERROR] Fallo git add.
    if "!NO_PAUSE!"=="0" pause
    exit /b 1
)

git diff --cached --quiet
if errorlevel 1 (
    echo [2/5] Guardando commit: "!MSG!"
    git commit -m "!MSG!"
    if errorlevel 1 (
        echo [ERROR] No se pudo crear el commit.
        if "!NO_PAUSE!"=="0" pause
        exit /b 1
    )
) else (
    echo [2/5] No hay cambios nuevos locales para commitear.
)

echo [3/5] Sincronizando con GitHub origin (pull --rebase si existe la rama)...
git ls-remote --exit-code --heads origin "!BRANCH!" >nul 2>&1
if not errorlevel 1 (
    git pull --rebase origin "!BRANCH!"
    if errorlevel 1 (
        echo [ERROR] Hubo un conflicto al traer cambios de GitHub.
        echo Resuelve los conflictos o ejecuta: git rebase --abort
        if "!NO_PAUSE!"=="0" pause
        exit /b 1
    )
)

echo [4/5] Subiendo cambios a origin (!ORIGIN_URL!)...
git push -u origin "!BRANCH!"
if errorlevel 1 (
    where gh >nul 2>&1
    if not errorlevel 1 (
        echo.
        echo [AVISO] Si falto permiso 'workflow' o elegiste otra cuenta, vuelve a autenticar en el navegador:
        if "!NO_PAUSE!"=="0" (
            set /p REAUTH="Abrir navegador para iniciar sesion en GitHub ahora? (S/N): "
            if /i "!REAUTH!"=="S" (
                gh auth login -h github.com -p https -s workflow -w
                if not errorlevel 1 (
                    git push -u origin "!BRANCH!"
                    if not errorlevel 1 goto :sync_app
                )
            )
        )
    )
    echo.
    echo [ERROR] No se pudo subir a origin.
    if "!NO_PAUSE!"=="0" pause
    exit /b 1
)

:sync_app
echo.
echo [5/5] Sincronizando AquaPanel y Chofer en !APP_REPO_URL!...
set "APP_TMP=%TEMP%\aguapanel_sync_app_%RANDOM%"
if exist "!APP_TMP!" rmdir /s /q "!APP_TMP!"
git clone --depth 1 --branch "!APP_BRANCH!" "!APP_REPO_URL!" "!APP_TMP!"
if errorlevel 1 (
    echo [ERROR] No se pudo clonar !APP_REPO_URL!.
    if "!NO_PAUSE!"=="0" pause
    exit /b 1
)

if exist "AguaPanel (9).html" copy /Y "AguaPanel (9).html" "!APP_TMP!\AguaPanel.html" >nul
if exist "Chofer (8).html" copy /Y "Chofer (8).html" "!APP_TMP!\Chofer.html" >nul
if exist "agua-guia.css" copy /Y "agua-guia.css" "!APP_TMP!\agua-guia.css" >nul
if exist "agua-guia.js" copy /Y "agua-guia.js" "!APP_TMP!\agua-guia.js" >nul
if exist "botellones_chofer.sql" copy /Y "botellones_chofer.sql" "!APP_TMP!\botellones_chofer.sql" >nul

pushd "!APP_TMP!"
where gh >nul 2>&1
if not errorlevel 1 (
    call :config_gh_helper
)
if not "!GIT_USER!"=="" git config user.name "!GIT_USER!"
if not "!GIT_EMAIL!"=="" git config user.email "!GIT_EMAIL!"

git add AguaPanel.html Chofer.html agua-guia.css agua-guia.js botellones_chofer.sql
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "!MSG!"
    if errorlevel 1 (
        popd
        rmdir /s /q "!APP_TMP!" >nul 2>&1
        echo [ERROR] No se pudo crear el commit en App.git.
        if "!NO_PAUSE!"=="0" pause
        exit /b 1
    )
    git push origin "!APP_BRANCH!"
    if errorlevel 1 (
        popd
        rmdir /s /q "!APP_TMP!" >nul 2>&1
        echo [ERROR] No se pudo subir a !APP_REPO_URL!.
        if "!NO_PAUSE!"=="0" pause
        exit /b 1
    )
    echo [OK] Cambios subidos a !APP_REPO_URL! (!APP_BRANCH!)
) else (
    echo [OK] !APP_REPO_URL! ya estaba actualizado.
)
popd
rmdir /s /q "!APP_TMP!" >nul 2>&1

:push_ok
echo.
echo ============================================
echo   LISTO: Cambios subidos a GitHub
echo   - origin: !ORIGIN_URL! (!BRANCH!)
echo   - App:    !APP_REPO_URL! (!APP_BRANCH!)
echo ============================================
if "!NO_PAUSE!"=="0" pause
exit /b 0

:config_gh_helper
setlocal disabledelayedexpansion
git config --local --unset-all credential.helper >nul 2>&1
git config --local --add credential.helper ""
git config --local --add credential.helper "!gh auth git-credential"
endlocal
exit /b 0
