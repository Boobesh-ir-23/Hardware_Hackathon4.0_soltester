@echo off
setlocal
cd /d "%~dp0"
for %%P in (python py) do (
  %%P -c "from serial import Serial; from serial.tools import list_ports" 2>nul && (
    set "PY=%%P"
    goto run
  )
)
set "PY=python"
python -c "import sys" 2>nul || set "PY=py"
%PY% -m pip install pyserial
%PY% -c "from serial import Serial; from serial.tools import list_ports" || (
  echo Cannot load pyserial with %PY%. Check your Python installation and run %PY% -m pip install pyserial
  pause
  exit /b 1
)
:run
%PY% serve.py
pause
