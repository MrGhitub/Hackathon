@echo off
chcp 65001 >nul
title MOKENGELI - demarrage (SIMULATION)
cd /d "%~dp0"

where node >nul 2>nul || (echo Node.js est introuvable. Installez Node 20 ou plus : https://nodejs.org & pause & exit /b 1)

echo [1/4] Installation des dependances...
if exist node_modules\.package-lock.json (echo Dependances deja installees.) else (call npm install --no-audit --no-fund || (echo Echec de npm install. Lancez reinitialiser.bat. & pause & exit /b 1))

if not exist "apps\api\.env" copy "apps\api\.env.example" "apps\api\.env" >nul

echo [2/4] Preparation de la base de demo...
call npm run setup || (echo Echec de la preparation de la base & pause & exit /b 1)

echo [3/4] Lancement de l API (fenetre separee)...
start "MOKENGELI API" cmd /k npm run dev:api
timeout /t 10 /nobreak >nul

echo [4/4] Lancement du dashboard (fenetre separee)...
start "MOKENGELI Web" cmd /k npm run dev:web
timeout /t 6 /nobreak >nul

start "" http://localhost:5173
echo.
echo Dashboard : http://localhost:5173
echo Identifiant : ingenieur   Mot de passe : mokengeli
echo Pour arreter : fermez les fenetres "MOKENGELI API" et "MOKENGELI Web".
pause
