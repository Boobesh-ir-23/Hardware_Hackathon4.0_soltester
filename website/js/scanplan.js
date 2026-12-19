// Use only repeated hits measured in the front connector row in the same fixture.
// No extrapolation into other rows or outside the measured interval.
const row = [[17.234,0],[21.72,.4],[24.23,1.2],[31.07,1.685],[37.39,1],[44.702,0]];
export function rackCorrection(x,y) {
  if(Math.abs(y-5)>.01) return 0;
  const i=row.findIndex(([k])=>k>=x);
  if(i<=0)return 0;
  const [a,p]=row[i-1], [b,q]=row[i];
  return p+(q-p)*(x-a)/(b-a);
}

// The first pass visits one location per pad. A retry searches nearby untried
// locations using the latest corrections. Never relax the neighbour guard.
export function candidates(pre,tried) {
  const step=.4, options=[];
  for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++) {
    const d=Math.hypot(i,j);
    if (d>4)continue;
    const dx=pre[0]+i*step, dy=pre[1]+j*step;
    if (tried.some(([u,v])=>Math.hypot(dx-u,dy-v)<.25)) continue;
    options.push([i*step,j*step,d*step]);
  }
  return options.sort((a,b)=>a[2]-b[2] || Math.abs(a[0])-Math.abs(b[0]));
}
