@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === Telechargement de tous les jeux AnkerGames ===
echo (GTA en priorite, reprise auto si coupe)
echo.
python scripts\download_all.py %*
echo.
if errorlevel 1 (
    echo Fin avec erreur - regarde les lignes ci-dessus.
) else (
    echo Termine. Relance le launcher pour voir tous les jeux.
)
echo.
pause