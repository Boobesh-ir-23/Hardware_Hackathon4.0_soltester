#!/bin/bash
# Rebuilds the schematic and the board, then runs both KiCad checks. Run from Git Bash.
set -e; cd "$(dirname "$0")"; K="/c/Program Files/KiCad/9.0/bin"; N=Tester-Controller; mkdir -p checks
python scripts/schematic.py
"$K/kicad-cli.exe" sch erc --severity-all -o checks/ERC.txt $N.kicad_sch
"$K/kicad-cli.exe" sch export netlist -o checks/$N.net $N.kicad_sch >/dev/null
"$K/python.exe" scripts/board.py checks/$N.net
"$K/kicad-cli.exe" pcb drc --severity-all --schematic-parity -o checks/DRC.txt $N.kicad_pcb
