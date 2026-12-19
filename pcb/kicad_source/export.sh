#!/bin/bash
# Exports the files Lion Circuits needs into ../Output/PCB. Run build.sh first.
set -e; cd "$(dirname "$0")"; K="/c/Program Files/KiCad/9.0/bin/kicad-cli.exe"; N=Tester-Controller; O=../Output/PCB; G=$O/gerbers; mkdir -p $G
rm -f $G/$N*
"$K" pcb export gerbers -l F.Cu,B.Cu,F.Mask,B.Mask,F.SilkS,B.SilkS,Edge.Cuts --subtract-soldermask -o $G/ $N.kicad_pcb >/dev/null
"$K" pcb export drill --format excellon --excellon-units mm --excellon-separate-th -o $G/ $N.kicad_pcb >/dev/null
mv $G/$N-Edge_Cuts.gm1 $G/$N-Edge_Cuts.gko
python - <<'P'
import zipfile, pathlib
g = pathlib.Path("../Output/PCB/gerbers")
with zipfile.ZipFile("../Output/PCB/Tester-Controller-Gerbers.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(g.iterdir()): z.write(f, f.name); print(f.name, f.stat().st_size)
P
"$K" sch export pdf -o $O/Schematic.pdf $N.kicad_sch >/dev/null
"$K" pcb export pdf --mode-single -l F.Cu,F.Mask,F.SilkS,Edge.Cuts --black-and-white -o "$O/Print-at-100-percent.pdf" $N.kicad_pcb >/dev/null
"$K" pcb render --side top --background opaque -w 1600 -h 1150 -o $O/Board-top.png $N.kicad_pcb >/dev/null
"$K" pcb render --side bottom --background opaque -w 1600 -h 1150 -o $O/Board-bottom.png $N.kicad_pcb >/dev/null
"$K" sch export bom --fields 'Reference,Value,Footprint,${QUANTITY}' --labels 'Ref,Value,Footprint,Qty' --group-by Value,Footprint -o $O/Parts-on-board.csv $N.kicad_sch >/dev/null
