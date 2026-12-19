import numpy as np, math
from scipy.spatial.distance import cdist
rng=np.random.default_rng(1)
# Assumptions: 60x60mm 2-layer FR4 board on insulated metal plate, 35 signal nets, 2-5 pads each.
TOP=.047; BOT=.12; PAD=.25   # pF/mm top trace, pF/mm bottom trace over film, pF per pad (hand estimates)
def mst(P):
    D=cdist(P,P);I=[0];e=[]
    while len(I)<len(P):
        b=min(((D[i,j],i,j) for i in I for j in range(len(P)) if j not in I));I.append(b[2]);e.append(b)
    return e
def board():
    nets=[]
    for _ in range(35):
        c=rng.uniform(5,55,2);P=np.clip(c+rng.normal(0,9,(rng.integers(2,6),2)),2,58)
        nets.append((P,[(1.2*d,i,j,TOP if rng.random()<.5 else BOT) for d,i,j in mst(P)]))
    return nets
def comps(n,es):
    p=list(range(n))
    def f(x):
        while p[x]!=x:x=p[x]
        return x
    for _,i,j,_ in es:p[f(i)]=f(j)
    return [f(x) for x in range(n)]
def trial(noise,model,fault):
    nets=board();exp=[PAD*len(P)+sum(l*c for l,_,_,c in e) for P,e in nets]
    mult=np.exp(rng.normal(0,model,len(nets)));read=[];bad=set()
    k=rng.integers(len(nets)) if fault else -1;m=-1
    if fault=='short':
        cs=np.array([P.mean(0) for P,_ in nets]);d=np.hypot(*(cs-cs[k]).T);d[k]=9e9;m=int(np.argsort(d)[rng.integers(3)])
    true=[exp[i]*mult[i] for i in range(len(nets))]
    for i,(P,e) in enumerate(nets):
        v=np.full(len(P),true[i])
        if fault=='open' and i==k:
            q=rng.integers(len(e));fr=rng.random();l,a,b,c=e[q];rest=e[:q]+e[q+1:];lab=np.array(comps(len(P),rest))
            def part(L,ext):
                return (PAD*(lab==L).sum()+sum(x[0]*x[3] for x in rest if lab[x[1]]==L)+ext*l*c)*mult[i]
            v=np.where(lab==lab[a],part(lab[a],fr),part(lab[b],1-fr))
        if fault=='short' and i in(k,m): v[:]=true[k]+true[m]
        read.append(v+rng.normal(0,noise,len(P)))
    s=set()
    for i,v in enumerate(read):
        if np.ptp(v)>max(5.5*noise,.05*v.mean()): s.add(i)            # pads of one net disagree
        if abs(math.log(max(v.mean(),.01)/exp[i]))>4*math.hypot(.06,noise/exp[i]/math.sqrt(len(v))): s.add(i)
    hit=(k in s or (fault=='short' and m in s)) if fault else None
    return hit,len(s-{k,m})
print('noise_pF layout_err | opens% shorts% | false suspect nets/board (35 nets)')
for model in(.05,.10):
  for noise in(.02,.05,.1,.2,.5):
    N=1500;o=[trial(noise,model,'open') for _ in range(N)];h=[trial(noise,model,'short') for _ in range(N)];g=[trial(noise,model,None) for _ in range(N)]
    print(f'{noise:6} {model:6} | {100*np.mean([x[0] for x in o]):5.1f} {100*np.mean([x[0] for x in h]):5.1f} | {np.mean([x[1] for x in g]):.2f}')
print('\nfirst-touch hit% : per-axis sigma vs pad diameter')
for s in(.1,.15,.2,.3,.5,1.,1.5): print(s,[f'{d}mm {100*(1-math.exp(-(d/2)**2/(2*s*s))):.1f}' for d in(1.0,1.5,2.0)])
T=[];n=[];pairs=[]
for _ in range(100):
    nets=board();P=np.vstack([p for p,_ in nets]);left=list(range(1,len(P)));c=0;t=0
    while left:
        d=np.abs(P[left]-P[c]).max(1);q=int(d.argmin());t+=d[q]/8+.3+1.1;c=left.pop(q)   # 8mm/s, settle+overshoot .3s, touch/measure/lift 1.1s
    T.append(t);n.append(len(P));N=len(nets);pairs.append(len(P)-N+N*(N-1)//2)
print(f'\npads {np.mean(n):.0f}; one-touch scan {np.mean(T)/60:.1f} min; exhaustive two-probe tests {np.mean(pairs):.0f} x 2.8s = {np.mean(pairs)*2.8/60:.0f} min')
r=6;print('mm/step (12T m1 pinion)',2*math.pi*r/2038,'speed@15rpm',2*math.pi*r/4,'backlash 1-2deg mm',[round(math.radians(a)*r,2) for a in(1,2)])
