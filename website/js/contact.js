// A touch is provisional until a separate lift/drop reproduces it.
export function usable(r) {
  return !r.frozen && [r.delta,r.hover,r.touch,r.hoverSd,r.touchSd].every(Number.isFinite)
    && r.delta >= 800 && r.delta > 5 * Math.hypot(r.hoverSd,r.touchSd);
}
export async function confirmContact(drop, retryMiss) {
  const samples = [];
  for (let i=0; i<3; i++) {
    const r = await drop();
    if (r.frozen) throw Error('Touch sensor froze. Check probe isolation.');
    if (!usable(r)) {
      if (!samples.length && (!retryMiss || i>0)) break;
      continue;
    }
    for (const prior of samples) {
      if (Math.abs(prior.delta-r.delta) <= 0.2*Math.max(prior.delta,r.delta)) {
        const mean = {...r};
        for (const k of ['delta','hover','touch']) mean[k]=(prior[k]+r[k])/2;
        return {...mean, repeats:[prior.delta,r.delta]};
      }
    }
    samples.push(r);
  }
  return null;
}

export function audit(n, results, golden, tol, judge) {
  const readings=[], missing=[], pairs=[];
  for (const p of n.pads) {
    const r=results.get(p.key);
    if (r?.contact && Number.isFinite(r.pf)) readings.push({pad:p.key,pf:r.pf});
    else missing.push(p.key);
  }
  const j=judge(readings,golden,tol);
  if (missing.length && n.pads.some(p=>results.has(p.key))) {
    j.verdict='incomplete';
    j.notes.unshift('Recheck missing or unverified pads — '+missing.join(', '));
  }
  for (const [i,a] of n.pads.entries()) for (const b of n.pads.slice(i+1)) {
    const x=results.get(a.key), y=results.get(b.key);
    const state=!(x?.contact && y?.contact) ? 'Unknown' :
      Math.abs(x.pf-y.pf)>Math.max(x.pf,y.pf)*tol.pct/100+tol.abs ? 'Possible open' : 'Consistent';
    pairs.push([n.name,a.key,b.key,state]);
  }
  if (pairs.some(p=>p[3]==='Possible open') && !missing.length && j.verdict==='pass') {
    j.verdict='open'; j.notes.push('Pad pair differs beyond tolerance');
  }
  return {n,readings,j,pairs};
}
