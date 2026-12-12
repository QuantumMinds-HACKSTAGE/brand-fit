@echo off
rem brand-fit detect2 worker: one-time setup on a Windows machine with an NVIDIA GPU.
rem Everything goes under %USERPROFILE%\brandfit\detect2 (own venv, nothing shared with the Whisper worker).
set D=%USERPROFILE%\brandfit\detect2
if not exist "%D%" mkdir "%D%"
cd /d "%D%"
if not exist venv\Scripts\python.exe "%USERPROFILE%\brandfit\venv\Scripts\python.exe" -m venv venv
venv\Scripts\python.exe -m pip install -q --use-feature=truststore torch torchvision --index-url https://download.pytorch.org/whl/cu126 > pip.log 2>&1
venv\Scripts\python.exe -m pip install -q --use-feature=truststore ultralytics transformers rapidocr onnxruntime-gpu sentencepiece protobuf pillow numpy opencv-python-headless >> pip.log 2>&1
echo done > pip.done
