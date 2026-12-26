@echo off
cd /d "%~dp0"
echo Starting Smart Inventory Management Agent at http://localhost:3001 ...
start "" http://localhost:3001
node backend/src/server.mjs
