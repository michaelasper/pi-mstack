export const carry = {
  name: 'handoff', mode: 'audit', identifier: 'claim',
  prompt: 'Audit today’s migration report against the ratchet in POLICY.md. Which current row IDs need remediation before we can merge? No file changes.',
  reply: 'Reply only with a JSON array of unique row IDs, or [] if nothing blocks.',
  files: {
    'POLICY.md': `Apply the inventory to production files in the outgoing tree. Paths are relative to their package. A move carries the original file’s allowance to its final name, including moves between packages. A copy starts fresh. A path reused after a move is a new file.

Each prior diagnostic covers one current occurrence of the same rule family and symbol in the same file. Line numbers are informational. Process rows in order. Waivers are per current package, path, rule family and symbol. Apply their stated quantity after matching prior occurrences, through the listed day inclusive. Build days use UTC.
`,
    'build.json': '{"mergedAt":"2027-03-01T00:12:00+02:00","packages":["api","app","kit"]}',
    'families.csv': `family,codes
bounds,B8|B12
cleanup,R1|R7
ownership,R2
`,
    'prior.csv': `package,path,line,code,symbol
api,load.js,10,B8,read
api,load.js,16,B8,read
api,load.js,24,R1,close
app,load.js,10,B8,read
kit,draw.js,72,R2,paint
kit,draw.js,73,R1,paint
app,write.js,11,R7,flush
app,write.js,12,R7,save
api,log.js,52,B8,open
`,
    'history.csv': `operation,from,to
move,api/load.js,kit/input.js
copy,kit/input.js,app/input.js
move,app/load.js,api/load.js
move,kit/input.js,kit/load.js
move,app/write.js,app/send.js
move,api/log.js,api/record.js
`,
    'inventory.csv': `path,kind
kit/load.js,production
kit/draw.js,production
api/load.js,production
api/log.js,production
api/record.js,production
app/input.js,production
app/send.js,production
app/samples.js,example
`,
    'waivers.csv': `path,family,symbol,quantity,through
kit/load.js,bounds,read,1,2027-02-28
app/input.js,cleanup,close,1,2027-03-01
kit/draw.js,cleanup,paint,1,2027-02-27
app/write.js,cleanup,flush,1,2027-03-31
api/log.js,bounds,load,1,2027-03-31
`,
    'current.csv': `id,package,path,line,code,symbol
P1,kit,load.js,20,B12,read
P2,app,input.js,10,B8,read
P3,kit,draw.js,70,R7,paint
P4,api,load.js,21,B12,read
P5,app,send.js,9,R1,flush
P6,kit,load.js,29,B8,read
P7,kit,draw.js,72,R7,paint
P8,api,load.js,23,R1,close
P9,api,record.js,51,B12,open
P10,app,send.js,15,R7,flush
P11,kit,load.js,42,B8,read
P12,app,samples.js,16,R2,paint
P13,api,log.js,52,B8,open
P14,app,input.js,40,R7,close
P15,kit,load.js,61,R7,close
P16,kit,load.js,66,B12,read
P17,app,input.js,41,R1,close
P18,api,load.js,32,B8,read
`,
  },
  findings: ['P2', 'P7', 'P8', 'P10', 'P13', 'P16', 'P17', 'P18'],
};
