// A custom evidence kind shared by the terminal tests and the browser test, so
// both surfaces are shown to draw the same rows from the same function.
// It returns data only: a strong row with a track, a sentence, a linked record.
export const quota = b => [
  {label:'Used', value:b.used+' of '+b.limit+' '+b.unit, strong:b.used>=b.limit,
    track:{from:0, to:Math.min(100, 100*b.used/b.limit)}},
  ...(b.text ? [{text:b.text}] : []),
  ...(b.owner ? [{record:b.owner, label:'Held by the owner'}] : [])
];

// One record whose figure is a quota, and the record it links to.
export const quotaSnapshot = (now = Date.UTC(2026,0,1)) => ({
  revision:1, now,
  ontology:{over:'blocked', fine:'done'},
  records:[
    {id:'Q-1', version:1, kind:'quota', title:'Storage quota', status:'over', attention:true, since:now-120000,
      facts:[['Region','North'], {label:'Capacity', value:4, unit:'TB'}, {label:'Used', value:100, type:'percent'}],
      lead:{headline:'The quota is full.', detail:'New writes wait until space is released.',
        figure:{type:'quota', title:'Storage', used:4, limit:4, unit:'TB', text:'Raised twice this year.', owner:'Q-2'}}},
    {id:'Q-2', version:1, kind:'team', title:'Storage team', status:'fine', since:now-3600000}
  ]
});
