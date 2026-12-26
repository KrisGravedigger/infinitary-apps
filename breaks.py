import subprocess,sys
F='src/core/cardLinks/cardLinks.ts'; src=open(F).read()
B=[("whole code",None,None),
("the first week holds though the service counts none","if (saved?.unlimited) return","if (saved?.unlimited && grows !== undefined && now >= grows) return"),
("the app refuses at the first week's 3 itself","allowance.inUse >= CARD_LINK_ALLOWANCE.links)","allowance.inUse >= allowance.links)"),
("the app never refuses at 10 itself","!allowance.unlimited && allowance.inUse >= CARD_LINK_ALLOWANCE.links","!allowance"),
("a lifted first mate's link is still held to 7 days","Math.min(choices.days, allowance.days)","Math.min(choices.days, this.deps.now() - (this.deps.store.fingerprint()?.firstLinkAt ?? 0) < CARD_LINK_FIRST_WEEK.lengthMs ? CARD_LINK_FIRST_WEEK.days : allowance.days)"),
("a refusal for too many open links leaves the count lifted","this.deps.store.countLifted(false);",""),
("a number from the service leaves the count lifted","this.deps.store.countLifted(made.value.unlimited);","if (made.value.unlimited) this.deps.store.countLifted(true);"),
]
bad=0
for name,a,b in B:
    s=src
    if a:
        assert s.count(a)==1,(name,s.count(a)); s=s.replace(a,b)
    open(F,'w').write(s)
    r=subprocess.run(['pnpm','exec','vitest','run','src/core/cardLinks/cardLinks.openCount.bounded.test.ts'],capture_output=True,text=True)
    out=r.stdout+r.stderr
    print('=====',name,'->','PASSED' if r.returncode==0 else 'FAILED',flush=True)
    print('\n'.join(l for l in out.splitlines() if any(k in l for k in ('AssertionError','✓','×','Tests ','Error:','passed','failed','+ ','- ')))[:3500] if a else out[-1500:],flush=True)
    if (r.returncode==0)==bool(a): bad=1
open(F,'w').write(src); sys.exit(bad)
