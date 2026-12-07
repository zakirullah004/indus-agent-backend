
@echo off
cd /d "D:\UNIVERSITY WORK\Fyp work\basic trail working\indusWEBAgent"

call .venv-chroma\Scripts\activate.bat

chroma run --path ./data/chromadb --port 8000

pause
