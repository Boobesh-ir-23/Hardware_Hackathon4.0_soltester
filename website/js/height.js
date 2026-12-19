// Diagnostic only. Current firmware implements incremental moves in 5 degree steps.
// These are commanded positions. There is no position encoder or force feedback.
export async function checkHeight(machine, stopped, update) {
  const check=()=>{ if (stopped()) throw Error('Stopped.'); };
  const state=await machine.state();
  if (!state.homed || state.servo!==40) throw Error('Home and raise the probe before the stationary test.');
  async function sample() {
    check();
    const r=await machine.raw();
    if (r.frozen || !Number.isFinite(r.mean) || !Number.isFinite(r.sd)) throw Error('Unusable raw sensor reading.');
    return r;
  }
  const up=await sample();
  try {
    for (let angle=35;angle>=-70;angle-=5) {
      check();
      const reply=await machine.cmd('-');
      if (!reply.includes('Servo at '+angle+' deg')) throw Error('Unexpected angle. Check servo settings.');
      await new Promise(resolve=>setTimeout(resolve,120));
      const r=await sample(), delta=r.mean-up.mean;
      update({angle,delta,sd:r.sd,hover:up.mean});
      if (delta>=800) return angle;
    }
    return null;
  } finally {
    const reply=await machine.cmd('u');
    if (!reply.includes('Servo at 40 deg')) throw Error('Could not confirm lift. Inspect the probe before moving.');
  }
}
