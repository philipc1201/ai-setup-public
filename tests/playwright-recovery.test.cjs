const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
test('real Firefox restart, isolated first tolerance, stalled restart checkpoint under --all', {
  skip: !process.env.RUN_BROWSER_TESTS || process.env.CHECK_ENGINE !== 'firefox'
},()=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'firefox-probe-'))
  const file=path.join(root,'probe.html')
  const hook=path.join(root,'inject.cjs')
  const script=require.resolve('../catalog-local/playwright-check/check.cjs')
  for(const f of [script,require.resolve('../catalog-local/playwright-check/inspect.cjs'),__filename])
    console.log(path.basename(f),require('node:crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex'))
  // Hold a real page before navigation. Never patch the replacement browser.
  fs.writeFileSync(hook,`
    const pw=require(require('node:path').join(require('node:os').homedir(),'.ai-dev-workflow/tools/playwright-check/node_modules/playwright'))
    const launch=pw.firefox.launch.bind(pw.firefox)
    pw.firefox.launch=async options=>{
      pw.firefox.launch=launch
      const b=await launch(options)
      const open=b.newPage.bind(b)
      let count=0
      b.newPage=async opts=>{
        const page=await open(opts)
        if(++count===(process.env.STALL_CLOSE?1:3)) return new Promise(()=>{})
        return page
      }
      if(process.env.STALL_CLOSE){
        const close=b.close.bind(b)
        b.close=async()=>{await close();return new Promise(()=>{})}
      }
      return b
    }
  `)
  function capture(mode, flags=[]){
    const p=spawnSync(process.execPath,[...(mode?['-r',hook]:[]),script,file,'button',
      mode==='stall'?'--all':'--browser=firefox','--strict','--wide','--out='+root,...flags],
      {encoding:'utf8',timeout:780000,env:{...process.env,STALL_CLOSE:mode==='stall'?'1':''}})
    console.log(mode||'compare',p.status,p.stderr.trim())
    if(mode==='recover') assert.match(p.stderr,/First-screen tolerance is looser/)
    assert.equal(p.status,mode==='recover'?0:1,p.stderr)
    const out=p.stdout.trim()
    return {out,rows:Object.values(JSON.parse(fs.readFileSync(path.join(out,'report.json'))))}
  }
  const write=color=>fs.writeFileSync(file,'<!doctype html><meta name="viewport" content="width=device-width"><style>body{height:2000px}button{position:absolute;bottom:4px}div{width:30px;height:30px;background:'+color+'}</style><div></div><button>View</button>')
  try{
    write('black')
    const first=capture('recover',['--first-tolerance=0.01'])
    assert.equal(first.rows.length,8)
    for(const [i,r] of first.rows.entries()){
      if(i<2) assert.deepEqual(r.launchNotes,[])
      else assert.match(r.launchNotes.join(),/firefox-narrow: Firefox new page timed out/)
      assert.equal(r.actions[0].bottomClearance,4)
      assert.deepEqual(r.issues,[])
    }
    write('red')
    const next=capture('', ['--baseline='+first.out,'--tolerance=0.01','--first-tolerance=0'])
    assert.equal(next.rows.length,8)
    for(const r of next.rows){
      assert.deepEqual(r.comparison.changed,['firstDiff'])
      assert.deepEqual(r.issues,['visualChange'])
    }
    const end=capture('stall')
    assert.equal(end.rows.length,25)
    for(const engine of ['chromium','webkit','firefox']) assert.equal(end.rows.filter(r=>r.engine===engine&&!r.failure).length,8)
    assert.match(end.rows.at(-1).failure,/Firefox shutdown stalled/)
    console.log('2 before restart plus 6 recovered, 8 first-only diffs, 24 preserved before shutdown failure')
  }finally{ fs.rmSync(root,{recursive:true,force:true}) }
})
