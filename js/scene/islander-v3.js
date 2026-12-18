// Wins Log • V3 islander. Local +Z faces forward. All details are built at runtime.
window.IslanderV3 = (()=>{
const T=THREE,pi=Math.PI,cos=Math.cos,sin=Math.sin,V=(...p)=>new T.Vector3(...p)
const clamp=x=>Math.max(0,Math.min(1,x)),smooth=x=>clamp(x)**2*(3-2*clamp(x))
function add(p,o,x=0,y=0,z=0){p.add(o);o.position.set(x,y,z);return o}
const node=(p,...xyz)=>add(p,new T.Group,...xyz)
const paint=(col,map)=>new T.MeshLambertMaterial({color:col,map:map||null,side:T.DoubleSide})
function mesh(p,geo,col,...xyz){return add(p,new T.Mesh(geo,col.isMaterial?col:paint(col)),...xyz)}
function oval(p,col,x,y,z,w,h,d,rot=0){let o=mesh(p,new T.SphereGeometry(1,12,9),col,x,y,z);o.scale.set(w,h,d);o.rotation.z=rot;return o}
function line(p,col,r,...pts){return mesh(p,new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(q=>V(...q))),10,r,6,false),col)}
function surface(p,col,N,M,fn){
 const pos=[],uv=[],ix=[]
 for(let j=0;j<=M;j++)for(let i=0;i<=N;i++){
 let u=i/N,v=j/M,a=j*(N+1)+i
 pos.push(...fn(u,v));uv.push(u,v)
 if(i*j)ix.push(a-N-2,a-N-1,a,a-N-2,a,a-1)
 }
 let b=new T.BufferGeometry;b.setAttribute('position',new T.Float32BufferAttribute(pos,3));b.setAttribute('uv',new T.Float32BufferAttribute(uv,2));b.setIndex(ix);b.computeVertexNormals();return mesh(p,b,col)
}
function turn(p,col,rows,x=0,y=0,z=0){
 let curve=new T.CatmullRomCurve3(rows.map(q=>V(q[1],q[0],q[2]||q[1])))
 let o=surface(p,col,24,12,(u,v)=>{let a=2*pi*(u-.5),q=curve.getPoint(v);return [q.x*sin(a),q.y,q.z*cos(a)]});o.position.set(x,y,z);return o
}
function canvas(w,h){let c=document.createElement('canvas');c.width=w;c.height=h;let tex=new T.CanvasTexture(c);tex.anisotropy=8;return [c.getContext('2d'),tex]}
function face(){
 const [g,tex]=canvas(1024,512);tex.encoding=T.sRGBEncoding
 function draw(em){
 g.save();g.scale(.5,.5)
 const cream='#ffddbc'
 g.fillStyle=cream;g.fillRect(0,0,2048,1024)
 g.translate(1024,520);g.scale(326,520);g.lineCap='round'
 function dot(x,y,w,h,col,r=0){g.fillStyle=col;g.beginPath();g.ellipse(x,y,w,h,r,0,pi*2);g.fill()}
 function arc(x,y,a,b,u,v,w,c){g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(a,b,u,v);g.strokeStyle=c;g.lineWidth=w;g.stroke()}
 for(let s of [-1,1]){
 g.save();g.scale(s,1);g.translate(.485,.158)
 let grad=g.createRadialGradient(.123,.241,.046,.123,.241,.303)
 grad.addColorStop(0,'#ff7766cd');grad.addColorStop(.65,'#ff80679b');grad.addColorStop(1,'#ff836500')
 dot(.126,.24,.306,.17,grad)
 dot(.125,.24,.201,.099,'#ff7e6a68')
 for(let j=-1;j<=1;j++)arc(.126+j*.061,.26,.14+j*.061,.235,.15+j*.061,.213,.013,'#ffdfbcbd')
 arc(-.115,-.298,-.018,-.353,.098,-.309,.024,'#753e2d')
 if(em==='happy'||em==='blink'){
 arc(-.153,.034,0,em==='blink'?.077:-.194,.146,.034,.041,'#3e2225')
 }else{
 dot(0,0,.201,.218,'#fffdf2')
 dot(-.023,-.001,.165,.207,'#2d2024')
 dot(-.019,.027,.144,.176,'#764434')
 dot(-.021,-.036,.144,.163,'#231b21')
 dot(-.04*s,-.109,.055,.047,'#fffefa')
 dot(.061*s,.098,.021,.018,'#fff0cc')
 {arc(.121,-.123,.18,-.125,.21,-.176,.028,'#39202a');arc(.15,-.073,.231,-.096,.251,-.125,.022,'#39202a')}
 }
 g.restore()
 }
 if(em==='wow')dot(0,.487,.088,.08,'#86372b')
 else if(em==='happy'){
 g.fillStyle='#6e302a';g.beginPath();g.moveTo(-.184,.44);g.quadraticCurveTo(0,.466,.184,.44);g.bezierCurveTo(.116,.673,-.137,.663,-.184,.44);g.fill()
 dot(0,.554,.085,.034,'#ff8b7a')
 }else if(em==='sad')arc(-.11,.51,0,.39,.11,.51,.029,'#622e25')
 else arc(-.144,.453,0,.592,.144,.453,.029,'#622e25')
 g.restore();tex.needsUpdate=true
 }
 draw('normal');return {draw,tex}
}
function faceShape(p,skin){
 surface(p,new T.MeshBasicMaterial({map:skin.tex}),44,32,(u,v)=>{
 let y=(v-.4921875)*1.969,a=(u-.5)*pi*2,f=Math.sqrt(Math.max(.0001,1-y*y/.936)),w=1+.08*Math.exp(-((y+.34)**2)/.068)
 return [.94*f*w*sin(a),y,.904*f*cos(a)]})
 let nose=mesh(p,new T.ConeGeometry(.091,.118,3),'#f1683f',0,-.255,.903)
 nose.rotation.set(.20,pi,-pi)
 for(let s of [-1,1]){
 oval(p,'#ffcfaa',s*.941,-.181,0,.16,.21,.132)
 oval(p,'#f49075',s*.984,-.185,.092,.076,.116,.041)
 }
}
function hair(p,style,sways){
 const color='#773929'
 const shade='#572724'
 const shine='#ac5c39'
 oval(p,shade,0,.03,-.276,1.019,1.026,.87)
 oval(p,color,0,.53,-.16,1.048,.644,.962)
 // Curved locks nestled around the brow
 const tuft=(x,y,w,h,r,z)=>oval(p,color,x,y,z,w,h,.225,r)
 if(style>0){
 const bow='#e86548'
 function leaf(q,x,y,z,k=1){
 let b=node(q,x,y,z);b.scale.setScalar(k)
 oval(b,'#749c48',.115,.065,0,.159,.077,.049,.42)
 oval(b,'#aaca5f',-.079,.092,0,.12,.06,.055,-.74)
 }
 function ribbon(q,x,y,z,k){
 let b=node(q,x,y,z);b.scale.setScalar(k)
 for(let s of [-1,1]){
 oval(b,bow,.137*s,.047,0,.14,.104,.082,.36*s)
 oval(b,bow,.08*s,-.096,0,.054,.136,.039,.48*s)
 }
 oval(b,'#f78c66',0,.012,.081,.078,.078,.056)
 }
 for(let s of [-1,1]){
 oval(p,color,s*.899,.136,.228,.173,.44,.367,s*.174)
 if(style===1){
 oval(p,shade,s*.761,-.25,-.306,.383,.622,.571,-s*.27)
 oval(p,color,s*.959,-.149,.103,.19,.579,.388,-.145*s)
 oval(p,color,s*.899,-.565,.201,.209,.208,.334)
 }
 if(style===2){
 oval(p,shade,s*.824,.767,-.379,.477,.475,.469)
 oval(p,color,s*.891,.83,-.302,.446,.452,.434)
 blossom(p,s*.91,.897,.135,.111)
 }
 if(style===3){
 const b=node(p,s*.857,-.24,-.161);sways.push([b,s])
 for(let j=0;j<6;j++)oval(b,j%2?color:shade,s*(.069+(j%2)*.125),-.09-j*.155,.058*j,.192-.012*j,.24-.016*j,.188-.011*j,s*(j%2?-.78:.78))
 oval(b,color,s*.14,-1.16,.355,.115,.211,.101,-s*.32)
 ribbon(b,s*.125,-.983,.447,.64)
 }
 if(style===5){
 oval(p,shade,.56*s,-.633,-.591,.564,1.094,.551,s*.092)
 oval(p,color,s*.987,-.222,-.139,.241,.647,.397,s*.04)
 oval(p,color,s*1.055,-.932,-.289,.293,.566,.331,-s*.09)
 oval(p,color,s*.84,-1.359,-.442,.351,.417,.392,-s*.45)
 blossom(p,s*.793,.374,.786,.121)
 }
 }
 if(style===4){
 let b=node(p,.789,1.037,-.55);sways.push([b,1])
 oval(b,shade,.278,-.47,-.148,.53,.77,.489,.27)
 oval(b,color,.378,-.986,-.094,.457,.781,.431,-.16)
 oval(b,color,.176,-1.436,-.126,.391,.438,.341,-.515)
 ribbon(p,.987,.978,.184,1.34)
 }
 if(style===1||style===2){
 for(let j=-2;j<=2;j++)tuft(.30*j,.624+.022*cos(j*4),.227,.373,.132*j,.817-.048*j*j)
 }else{
 tuft(-.689,.521,.224,.431,-.53,.549)
 tuft(-.423,.677,.238,.471,-.823,.727)
 tuft(.11,.729,.254,.511,.769,.731)
 tuft(.51,.681,.242,.472,.74,.635)
 tuft(.774,.515,.199,.342,.625,.513)
 }
 if(style===5)oval(p,shade,0,-.792,-.74,.868,.963,.476)
 if(style===2)leaf(p,.03,1.162,-.15,1.11)
 else if(style!==5){leaf(p,-.808,.53,.68,.81);blossom(p,-.802,.464,.756,.134)}
 return
 }
 for(let s of [-1,1]){
 oval(p,shade,s*.756,-.292,-.46,.379,.561,.429,-s*.34)
 oval(p,color,s*.899,.138,.234,.172,.434,.365,s*.178)
 }
 tuft(-.67,.60,.252,.434,-.59,.589)
 tuft(-.39,.685,.254,.492,-.74,.723)
 tuft(-.036,.735,.22,.416,.58,.775)
 tuft(.341,.72,.239,.476,.63,.739)
 tuft(.662,.611,.208,.404,.697,.611)
 oval(p,shade,.52,.956,-.215,.335,.183,.344)
 oval(p,color,.602,1.079,-.134,.35,.307,.369)
 oval(p,'#ffa832',.553,.936,-.123,.352,.085,.361)
 let sprout=node(p,.643,1.242,-.053);sprout.scale.setScalar(.73);sprout.name="sprout"
 line(sprout,'#507d41',.025,[0,0,0],[.056,.19,.039],[.079,.209,.039])
 oval(sprout,'#78ae42',.194,.234,.043,.188,.084,.083,.36)
 oval(sprout,'#a3c955',-.044,.22,.047,.131,.068,.081,-.39)
 blossom(p,-.792,.423,.757,.16)
 for(let s of [-1,1])for(let k=0;k<2;k++)oval(p,shine,s*(.314+k*.084),.70+.027*k,.959-k*.004,.026,.055,.014,s*.59)
}
function blossom(p,x,y,z,r){
 for(let k=0;k<5;k++){let a=2*pi*k/5;oval(p,'#fff8e2',x+sin(a)*r*.58,y+cos(a)*r*.58,z,.358*r,.56*r,.234*r,-a)}
 oval(p,'#ffb138',x,y,z+.02,r*.39,r*.39,.027)
}
function badge(p,col,x,y,z,w,h,r=.045){
 let s=new T.Shape
 s.moveTo(-w/2+r,-h/2);s.lineTo(w/2-r,-h/2);s.quadraticCurveTo(w/2,-h/2,w/2,-h/2+r);s.lineTo(w/2,h/2-r);s.quadraticCurveTo(w/2,h/2,w/2-r,h/2);s.lineTo(-w/2+r,h/2);s.quadraticCurveTo(-w/2,h/2,-w/2,h/2-r);s.lineTo(-w/2,-h/2+r);s.quadraticCurveTo(-w/2,-h/2,-w/2+r,-h/2)
 return mesh(p,new T.ExtrudeGeometry(s,{depth:.024,bevelEnabled:false}),col,x,y,z)
}
// Bake soft light into vertex colours, retaining one draw per moving part.
// The face has its own procedural canvas for expression changes.
function batch(group){
 const parts=[],light=V(-.35,.75,.56).normalize()
 group.updateWorldMatrix(true,true)
 const inv=group.matrixWorld.clone().invert()
 for(const obj of group.children.slice()){
  if(!obj.isMesh||obj.material.map)continue
  const g=obj.geometry.applyMatrix4(new T.Matrix4().multiplyMatrices(inv,obj.matrixWorld))
  const n=g.attributes.normal, v=V(),c=obj.material.color.clone().convertSRGBToLinear()
  const rgb=new Float32Array(n.count*3)
  for(let i=0;i<n.count;i++){
   const f=.73+.32*v.fromBufferAttribute(n,i).dot(light)
   rgb.set([c.r*f,c.g*f,c.b*f],i*3)
  }
  g.setAttribute("color",new T.BufferAttribute(rgb,3))
  g.deleteAttribute("normal");g.deleteAttribute("uv")
  if(!g.index)g.setIndex(Array.from({length:n.count},(_,i)=>i))
  parts.push(g);group.remove(obj);obj.material.dispose()
 }
 if(parts.length){
  const merged=T.BufferGeometryUtils.mergeBufferGeometries(parts)
  parts.forEach(g=>g.dispose())
  mesh(group,merged,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}))
 }
}
const cream='#fff2d0',skinTone='#ffdbbf'
const fabrics=['#ff9e35','#94bc8a','#77b3cc','#f7c34c','#dc7762','#6394ad']
function outfit(body,look){
 const gold=fabrics[look],deep=['#df641b','#548056','#436e8b','#cc7829','#9d4246','#335c78'][look]
 turn(body,look===3?gold:cream,[[.84,.447,.313],[1.25,.47,.332],[1.88,.45,.315],[2.032,.365,.24],[2.1,.16,.157]])
 if(look===3){
  // Rain cape, folded hood and patch pockets
  turn(body,gold,[[.68,.55,.39],[1.76,.49,.36],[2.02,.38,.24]])
  oval(body,deep,0,1.96,-.26,.48,.25,.235)
  for(const side of [-1,1])badge(body,deep,.32*side,1.03,.32,.19,.21)
  for(let j=0;j<3;j++)oval(body,cream,0,1.7-j*.306,.38,.05,.05,.032)
 }else if(look===4){
  turn(body,gold,[[.8,.493,.36],[1.38,.538,.369],[1.98,.414,.296]])
  for(const y of [1,1.28,1.56])turn(body,'#ffd89a',[[y,.542,.38],[y+.073,.54,.38]])
  oval(body,deep,0,1.96,0,.51,.16,.37)
  badge(body,deep,.22,1.57,.38,.186,.65)
  blossom(body,.22,1.38,.409,.068)
 }else if(look===5){
  turn(body,gold,[[.756,.47,.32],[1.18,.495,.36],[1.26,.468,.352]])
  badge(body,gold,0,1.446,.344,.58,.56)
  for(const s of [-1,1]){
   line(body,gold,.062,[s*.279,2.015,.137],[s*.254,1.819,.303],[s*.226,1.57,.363])
   oval(body,'#ffc05b',s*.218,1.63,.382,.051,.051,.024)
   oval(body,gold,s*.212,.763,0,.253,.225,.32)
  }
  badge(body,deep,0,1.353,.38,.32,.19)
 }else{
 turn(body,gold,[[.667,.528,.366],[.727,.54,.387],[1.056,.524,.392],[1.463,.502,.384],[1.538,.486,.375]])
 for(let s of [-1,1]){
 line(body,gold,.062,[s*.279,2.015,.137],[s*.254,1.819,.303],[s*.226,1.57,.363])
 oval(body,deep,s*.226,1.526,.388,.079,.081,.031)
 oval(body,'#fff2bc',s*.226,1.536,.414,.049,.049,.027)
 }
 badge(body,deep,0,1.184,.401,.368,.257,.078)
 blossom(body,0,1.184,.439,.083)
 turn(body,deep,[[.711,.54,.39],[.742,.539,.389]])
  for(let i=0;i<16;i++){let a=i*pi/8;oval(body,'#ffda82',.536*sin(a),.821,.393*cos(a),.019,.021,.016)}
 }
}
function limbs(arm,fore,leg,look,side){
 const cloth=look===3||look===4?fabrics[look]:cream
 // The seam starts inside the bodice and tapers towards the elbow.
 // Only the sleeve moves inward. The old joints and hand sockets stay put.
 const long=look===3||look===4
 const sleeve=turn(arm,cloth,[
  [-.091,.034,.036],[-.084,.036,.038],[-.054,.039,.044],
  [-.014,.04,.045],[.008,.032,.038],[.018,.017,.023],[.02,.001,.001]
 ])
 const pos=sleeve.geometry.attributes.position
 for(let j=0;j<pos.count;j++){
  const h=clamp((pos.getY(j)+.09)/.11)
  pos.setX(j,pos.getX(j)-side*(.004+.034*h))
 }
 sleeve.geometry.computeVertexNormals()
 oval(arm,long?cloth:skinTone,0,-.091,0,.024,.04,.025)
 oval(fore,skinTone,0,-.042,0,.022,.061,.023)
 oval(fore,skinTone,0,-.092,0,.031,.033,.031)
 if(long)turn(fore,cloth,[[-.07,.028],[-.06,.03],[-.012,.033],[.018,.031]])
 mesh(leg,new T.CylinderGeometry(.029,.024,.105,12),cream,0,-.043,0)
 for(const y of [-.03,-.055])mesh(leg,new T.CylinderGeometry(.03,.03,.012,12),'#df8d51',0,y,0)
 oval(leg,'#763f2c',0,-.099, .016,.044,.027,.059)
 oval(leg,'#ae6541',0,-.083,.047,.037,.009,.012)
 oval(leg,'#ffc57a',0,-.081,.058,.01,.009,.006)
}
const key='winslog.islander.v3'
let current,winAt=-10000
document.addEventListener('wins:change',e=>{
 if(e.detail&&e.detail.type==='complete')winAt=performance.now()
})
function prefs(){
 let p={}
 try{p=JSON.parse(localStorage.getItem(key))||{}}catch{}
 const valid=n=>Number.isInteger(n)&&n>=0&&n<6?n:0
 return {hair:valid(p.hair),look:valid(p.look),glasses:p.glasses===true}
}
function dispose(group){
 group.parent.remove(group)
 group.traverse(o=>{if(o.isMesh){o.geometry.dispose();if(o.material.map)o.material.map.dispose();o.material.dispose()}})
}
function bind(av,options=prefs()){
 if(av.skinV3)av.skinV3.parts.forEach(dispose)
 else{
  // Keep the original joints, including the two forearm pivots and all props.
  const clear=(g,keep=[])=>g.children.slice().forEach(o=>{if(!keep.includes(o))g.remove(o)})
  clear(av.head);clear(av.body,[...av.legs,...av.arms.map(a=>a.arm)])
  av.arms.forEach(a=>{clear(a.arm,[a.fore]);clear(a.fore)})
  av.legs.forEach(l=>clear(l))
 }
 const parts=[],sways=[],skin=face()
 const can=av.rig.children.find(o=>o.children.some(m=>m.geometry?.parameters?.height===.07 && m.geometry.parameters.radiusTop===.04))
 const rod=av.rig.children.find(o=>o.children.some(m=>m.geometry?.parameters?.height===.9))
 const pad=av.rig.children.find(o=>o.children.some(m=>m.geometry?.parameters?.width===.12 && m.geometry.parameters.depth===.02))
 function part(parent){const p=node(parent);parts.push(p);return p}
 const head=part(av.head),body=part(av.body)
 head.scale.set(.214,.181,.198);head.position.y=-.052
 body.scale.set(.266,.192,.263)
 faceShape(head,skin);hair(head,options.hair,sways)
 const sprout=head.getObjectByName('sprout')||node(head,0,1.28,0)
 const flower=node(sprout,.076,.258,.08)
 blossom(flower,0,0,0,.217);flower.visible=false
 const glasses=node(head,0,-.168,.924)
 for(const s of [-1,1])mesh(glasses,new T.TorusGeometry(.314,.032,7,28),'#fff9ee',s*.421,0,0)
 mesh(glasses,new T.BoxGeometry(.224,.049,.04),cream)
 glasses.visible=!!options.glasses
 outfit(body,options.look)
 // A short gusset remains sewn to the bodice when a sleeve rotates up.
 const seam=options.look===3||options.look===4?fabrics[options.look]:cream
 for(const side of [-1,1])oval(body,seam,side*.49,1.86,0,.135,.179,.144)
 const sleeves=av.arms.map(a=>part(a.arm))
 av.arms.forEach((a,i)=>limbs(sleeves[i],part(a.fore),part(av.legs[i]),options.look,i?1:-1))
 const bouquet=part(av.arms[0].fore)
 bouquet.position.set(0,-.092,0);bouquet.scale.setScalar(.14)
 line(bouquet,'#7db455',.021,[0,0,0],[.16,-.26,0],[.25,-.43,0])
 blossom(bouquet,.25,-.43,0,.244);bouquet.visible=false
 ;[...parts,...sways.map(a=>a[0]),flower,sprout,glasses].forEach(batch)
 current=av
 av.skinV3={sleeves,rod,can,pad,grips:[V(),V()],parts,skin,sways,flower,sprout,glasses,bouquet,options,em:'normal'}
}
function animate(P,state,now,rain){
 const av=P.av,s=av.skinV3,t=now/1000,hp=av.head.parent
 // Relax only the outward flare of a free arm. Authored reaches (tools,
 // keyboard, umbrella, etc.) use their original shoulder rotations.
 if(!P.poseOver){
  for(let i=0;i<2;i++){
   const a=av.arms[i],d=i?1:-1
   if(Math.abs(a.arm.rotation.z-d*.62)<.0001 && Math.abs(a.fore.rotation.z+d*.5)<.0001){
    a.arm.rotation.z=d*.23
    a.fore.rotation.z=-d*.31
   }
  }
 }
 for(const sleeve of s.sleeves){
  sleeve.rotation.z=0
  sleeve.position.set(0,0,0)
 }
 const age=(now-winAt)/1000
 const bloom=smooth(age/.48)*smooth((3.45-age)/.64)
 s.flower.visible=bloom>0
 if(bloom){s.flower.scale.setScalar(bloom*(1+.09*sin(age*6)));s.flower.rotation.z=.23*sin(age*3)}
 s.sprout.rotation.z=.085*sin(t*2)+.19*bloom*sin(age*6)
 for(const [p,d] of s.sways){
  p.rotation.x=av.head.rotation.x*.7+.035*sin(t*2)
  p.rotation.z=d*.038*sin(t*2)+av.head.rotation.z*.6
 }
 s.glasses.visible=!!s.options.glasses&&(state!=='sleep'||!!P.poseOver)
 let em=P.expr||'normal'
 if(state==='sleep')em='blink'
 if(state==='wave'||state==='happy'||bloom||em==='laugh')em='happy'
 if(P.poseOver&&P.poseOver.face)em=P.poseOver.face
 if(em==='surprised')em='wow'
 if(em==='sleepy')em='blink'
 if(em==='normal'&&t%4.37<.13)em='blink'
 s.bouquet.visible=false
 // The built-in can and console are rig siblings. Snap to the actual grip
 // after posing, including the slight alternating motion of the wrists.
 if((state==='work'&&s.can)||(state==='game'&&s.pad)){
  if(state==='game'){
   av.arms.forEach((a,i)=>{a.arm.rotation.z=(i?1:-1)*-.32;a.fore.rotation.z=(i?1:-1)*.08})
  }
  const grip=i=>av.rig.worldToLocal(av.handAnchors[i].getWorldPosition(s.grips[i]))
  if(state==='work'){
   s.can.position.copy(grip(0)).sub(V(0,.06,-.005).applyQuaternion(s.can.quaternion))
  }else{
   s.pad.position.copy(grip(0)).lerp(grip(1),.5)
   s.pad.scale.x=1.42
  }
 }
 // At the V3 desk the tabletop is .88 above the floor. Keep the seated
 // origin fixed and lean in so the alternating hands clear its front edge.
 if(state==='type'&&P.mode==='sit'&&!P.poseOver){
  av.rig.rotation.x=.238
  hp.rotation.x-=.14
  av.arms.forEach((a,i)=>{
   a.arm.rotation.set(-1.59,0,(i?1:-1)*-.32)
   a.fore.rotation.set(-.55+.09*sin(t*16+i*pi),0,0)
  })
 }
 if(state==='fish'&&s.rod){
  const wrist=av.handAnchors[0].getWorldPosition(s.grips[0])
  s.rod.position.copy(av.rig.worldToLocal(wrist))
  s.rod.translateY(-.055)
 }
 if(state==='weed'){
  av.rig.rotation.x=.56+.1*sin(t*5)
  av.arms[0].arm.rotation.x=-.23+.23*sin(t*5)
 }else if(state==='stand'&&!rain&&!P.poseOver&&!(P.poseUntil>now)&&!bloom){
  if(!s.rest)s.rest=t
  const elapsed=demoGesture>=0?demoGesture*7+5:t-s.rest,phase=elapsed%7,gesture=Math.floor(elapsed/7)%4
  const k=smooth((phase-3.9)/.66)*smooth((6.7-phase)/.74)
  if(gesture===0)hp.rotation.y+=k*.36
  if(gesture===1){
   // Roll the sleeve around the elbow so the cuff follows the raised arm.
   av.arms.forEach((a,i)=>{
    const d=i?1:-1,roll=-d*.46*k
    a.arm.rotation.z+=d*2.13*k
    const sleeve=s.sleeves[i]
    sleeve.rotation.z=roll
    sleeve.position.set(-.1*sin(roll),.1*(cos(roll)-1),0)
   })
   hp.rotation.x-=.18*k
   if(k>.55)em='happy'
  }
  if(gesture>=2){
   const arm=av.arms[0]
   arm.arm.rotation.x=-1.56*k;arm.fore.rotation.x=-1.04*k
   arm.arm.rotation.z*=1-k;arm.fore.rotation.z*=1-k
   hp.rotation.x+=.115*k
   if(gesture===2){
    arm.arm.rotation.x=-1.91*k
    arm.fore.rotation.x=-.56*k
    arm.fore.rotation.z=k*(.57+.14*sin(t*12))
    if(k>.52)em='blink'
   }else{
    s.bouquet.visible=k>0;s.bouquet.scale.setScalar(.19*k)
    s.bouquet.rotation.x=2.6*k-2.34
    if(k>.7)em='happy'
   }
  }
 }else s.rest=0
 if(s.em!==em){s.skin.draw(em);s.em=em}
}
// Render the same shapes once per swatch, without opening a second GPU context.
const icons=new Map()
function icon(kind,i){
 const id=kind+i
 if(icons.has(id))return icons.get(id)
 const scene=new T.Scene(),model=node(scene),renderer=window.__bench.renderer
 const portrait=kind==='hair',size=144
 if(portrait){
  faceShape(model,face());hair(model,i,[])
  model.position.y=-.21
 }else{
  outfit(model,i);model.position.y=-1.36
 }
 const r=portrait?1.62:.87,cam=new T.OrthographicCamera(-r,r,r,-r,.1,15)
 cam.position.set(.82,.55,5);cam.lookAt(0,0,0)
 scene.background=new T.Color('#fff6e3').convertSRGBToLinear()
 const target=new T.WebGLRenderTarget(size,size),old=renderer.getRenderTarget()
 target.texture.encoding=T.sRGBEncoding
 const c=document.createElement('canvas');c.width=c.height=size
 const g=c.getContext('2d'),data=g.createImageData(size,size),pixels=new Uint8Array(size*size*4)
 try{
  batch(model);model.children.filter(o=>o.isGroup).forEach(batch)
  renderer.setRenderTarget(target);renderer.render(scene,cam)
  renderer.readRenderTargetPixels(target,0,0,size,size,pixels)
 }finally{renderer.setRenderTarget(old);target.dispose();dispose(model)}
 for(let y=0;y<size;y++)data.data.set(pixels.subarray(y*size*4,(y+1)*size*4),(size-y-1)*size*4)
 g.putImageData(data,0,0)
 icons.set(id,c.toDataURL());return icons.get(id)
}
function mount(el){
 if(!el||!current)return
 const opts={...current.skinV3.options}
 function row(kind,n){
  const wrap=document.createElement('div')
  wrap.style.cssText='display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;margin:10px 0'
  el.appendChild(wrap)
  for(let i=0;i<n;i++){
   const b=document.createElement('button')
   b.type='button';b.style.cssText='width:100%;aspect-ratio:1;padding:1px;border-radius:25%;background:#fff6e3;overflow:hidden;cursor:pointer'
   const toggle=kind==='glasses'
   if(toggle)b.innerHTML='<svg viewBox="0 0 64 64" stroke="#734637" stroke-width="3" fill="none"><circle cx="17" cy="33" r="12"/><circle cx="47" cy="33" r="12"/><path d="M29 31Q32 28 35 31"/></svg>'
   else{
    const img=new Image();img.style.cssText='width:100%;display:block';b.appendChild(img)
    const load=()=>{if(el.isConnected)img.src=icon(kind,i)}
    if(icons.has(kind+i))load();else queue.push(load)
   }
   b.onclick=()=>{
    opts[kind]=toggle?!opts[kind]:i
    bind(current,opts)
    try{localStorage.setItem(key,JSON.stringify(opts))}catch{}
    refresh()
   }
   wrap.appendChild(b)
  }
  function refresh(){
   Array.from(wrap.children).forEach((b,i)=>{
    const on=kind==='glasses'?opts.glasses:opts[kind]===i
    b.setAttribute('aria-pressed',String(on))
    b.style.border='2px solid '+(on?'#839955':'#e6d6ba')
   })
  }
  refresh()
 }
 const queue=[]
 row('hair',6);row('look',6);row('glasses',1)
 function next(){if(el.isConnected&&queue.length){queue.shift()();requestAnimationFrame(next)}}
 requestAnimationFrame(next)
}
let preview,demoGesture=-1
function readPose(){
 const key=location.hash.startsWith('#pose=')?location.hash.slice(6):''
 demoGesture=['glance','stretch','rub','smell'].indexOf(key)
 if(demoGesture>=0){preview='stand';return}
 preview=location.hash.startsWith('#pose=')&&[...Chibi.POSES,'weed','water','harvest','plow','farm'].includes(key)?
  ({water:'work',harvest:'cut',plow:'dig',farm:'stand'}[key]||key):null
}
window.addEventListener('hashchange',readPose)
if(location.hash.startsWith('#pose='))readPose()
return {bind,animate,mount,preview:()=>preview}
})()
