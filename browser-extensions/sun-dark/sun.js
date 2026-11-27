// NOAA 일출/일몰 계산 (로컬, 인터넷 불필요). 반환: {rise:Date, set:Date}
function sunTimes(date, lat, lon){
  const rad=Math.PI/180, J1970=2440588, J2000=2451545, dayMs=864e5;
  const toJ=d=>d.valueOf()/dayMs-0.5+J1970, fromJ=j=>new Date((j+0.5-J1970)*dayMs);
  const d=toJ(date)-J2000, e=rad*23.4397;
  const lw=rad*-lon, phi=rad*lat;
  const n=Math.round(d-0.0009-lw/(2*Math.PI));
  const ds=0.0009+lw/(2*Math.PI)+n;
  const M=rad*(357.5291+0.98560028*ds);
  const C=rad*(1.9148*Math.sin(M)+0.02*Math.sin(2*M)+0.0003*Math.sin(3*M));
  const L=M+C+rad*102.9372+Math.PI;
  const dec=Math.asin(Math.sin(e)*Math.sin(L));
  const Jt=J2000+ds+0.0053*Math.sin(M)-0.0069*Math.sin(2*L);
  const h=-0.833*rad;
  const w=Math.acos((Math.sin(h)-Math.sin(phi)*Math.sin(dec))/(Math.cos(phi)*Math.cos(dec)));
  const a=0.0009+(w+lw)/(2*Math.PI)+n;
  const Jset=J2000+a+0.0053*Math.sin(M)-0.0069*Math.sin(2*L);
  const Jrise=Jt-(Jset-Jt);
  return {rise:fromJ(Jrise), set:fromJ(Jset)};
}
