@echo off
chcp 65001 >nul
title MOKENGELI - demarrage (SIMULATION)
cd /d "%~dp0"

where node >nul 2>nul || (echo Node.js est introuvable. Installez Node 20 ou plus : https://nodejs.org & pause & exit /b 1)

rem Backend = celui de l'equipe (main, port 3001) + module Bleu/Vert. Interface = apps/web (port 5173).
echo [1/4] Dependances...
if exist node_modules\.mokengeli-v4 (echo Dependances deja a jour.) else (
  call npm install --no-audit --no-fund || (echo Echec de npm install : verifiez la connexion puis relancez demarrer.bat. & pause & exit /b 1)
  echo ok> node_modules\.mokengeli-v4
)

rem Fichier .env : l'ancien (port 3000) est mis de cote, le nouveau pointe sur le port 3001.
if exist "apps\api\.env" (findstr /c:"PORT=3001" "apps\api\.env" >nul || (move /y "apps\api\.env" "apps\api\.env.ancien" >nul & echo Ancien .env garde sous apps\api\.env.ancien))
if not exist "apps\api\.env" copy "apps\api\.env.example" "apps\api\.env" >nul

echo [2/4] Base de test (SQLite)...
rem La base de test de l'ancienne version n'a pas le meme schema : elle est mise de cote une seule fois.
if not exist "apps\api\prisma\.mokengeli-v3" (
  if exist "apps\api\prisma\dev.db" move /y "apps\api\prisma\dev.db" "apps\api\prisma\dev-ancien.db" >nul
  echo ok> "apps\api\prisma\.mokengeli-v3"
)
call npm run prisma:push || (echo Echec de la preparation de la base & pause & exit /b 1)

echo [3/4] Lancement de l API de l'equipe (fenetre separee, port 3001)...
start "MOKENGELI API" cmd /k npm run dev:api
timeout /t 15 /nobreak >nul

echo [4/4] Lancement de la console et du telephone (fenetre separee)...
start "MOKENGELI Web" cmd /k npm run dev:web
timeout /t 6 /nobreak >nul

start "" http://localhost:5173
echo.
echo Console : http://localhost:5173   (API : http://localhost:3001)
echo Identifiant : ingenieur   Mot de passe : mokengeli
echo La base se remplit toute seule au premier demarrage (clients, agents, incidents passes).
echo Pour arreter : fermez les fenetres "MOKENGELI API" et "MOKENGELI Web".
pause
