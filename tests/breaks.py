"""Breaks the change once per guarded behavior and runs its test, which must fail; then restores the code."""
import subprocess,sys,re
V=['pnpm','exec','vitest','run','--retry=0','--maxWorkers=1']
K='src/core/call/liveVoiceKeys.ts';M='src/core/call/liveVoiceModels.ts'
C='src/core/connection/liveVoiceGeminiListCompatibility.ts';G='src/renderer/src/settings/LiveVoiceGroup.tsx'
S='src/renderer/src/settings/SupportedChoices.tsx'
UK='src/core/call/liveVoiceKeys.test.ts';UL='src/core/call/geminiList.test.ts'
UC='src/core/connection/liveVoiceGeminiListCompatibility.test.ts';B='tests/browser/live-voice-catalog.test.tsx'
BREAKS=[
 ('a supported name is missing',K,'["Gemini 3.8 Live", "Gemini 4 Live"]','["Gemini 3.8 Live"]',[UK,UL]),
 ('a refused region reads as any other failure',K,'if (status === 400 && body.includes(REGION_REFUSED)) return "region";','',[UL]),
 ('a refused key reads as any other failure',K,'if (status === 400 && body.includes("API_KEY_INVALID")) return "rejected";','',[UL]),
 ('a reached limit reads as any other failure',K,'if (status === 429) return "limited";','',[UL]),
 ('no way to Google reads as any other failure',K,'oversized ? "failed" : "unreachable"','"failed"',[UL]),
 ('a failed read shows an empty list',M,'this.geminiKey === "kept" && this.geminiModels)','this.geminiKey === "kept")',[UL]),
 ('a failed read drops the list held',M,'if (listed.why === "rejected") this.geminiModels = undefined;','this.geminiModels = undefined;',[UL]),
 ('a new key keeps what the replaced one held',M,'if (!this.geminiModels?.some((row) => !row.leftOut)) this.geminiModels = undefined;','',[UL]),
 ('voices left out are named beside an offered one',M,'if (!geminiModels?.length || geminiModels.some((row) => !row.leftOut)) return {};','if (!geminiModels?.length) return {};',[UL]),
 ('a voice left out is offered',M,'.filter((row) => !row.leftOut)\n        .map((row) => mark','.map((row) => mark',[UL]),
 ('an older view gets the new answer',C,'!LIVE_VOICE_VIEWS.has(channel) ||','true ||',[UC]),
 ('the row keeps its old words for voices left out',G,'{view.geminiLeftOut\n','{view.geminiLeftOut && false\n',[B]),
 ('the row says nothing of a refused region',G,'return m.settingsLiveVoiceWhyListRegion();','return undefined;',[B]),
 ('a failed read draws as any locked row',G,') : liveVoiceListUnread(entry.reason) ? (',') : false ? (',[B]),
 ('the row hides its state and menu',S,'tone === "muted" && !menu','tone === "muted"',[B]),
 ('the row has no key menu',G,'(entry.state === "ready" || liveVoiceListUnread(entry.reason))','entry.state === "ready"',[B]),
 ('a pick on an unread list is not named',G,' && !liveVoiceListUnread(entry.reason),',',',[B]),
]
BREAKS=[b for b in BREAKS if B not in b[4]]
bad=0
for name,f,a,b,tests in BREAKS:
    s=open(f).read()
    if s.count(a)!=1: print('CANNOT BREAK',name,s.count(a)); bad+=1; continue
    open(f,'w').write(s.replace(a,b))
    try:
        for t in tests:
            r=subprocess.run(V+[t],capture_output=True,text=True)
            out=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
            fails=sorted(set(re.findall(r'(?:FAIL|×)\s+(.*)',out)))
            tally=re.findall(r'^\s*Tests\s+.*$',out,re.M)
            ok=r.returncode!=0 and tally and 'failed' in tally[-1]
            print(('failed as it should' if ok else 'DID NOT FAIL'),'|',name,'|',t,'|',(tally or [out[-300:]])[-1].strip())
            for x in fails[:3]: print('    ',x[:170])
            bad+=not ok
    finally: open(f,'w').write(s)
print('breaks that did not fail:',bad); sys.exit(bad)
