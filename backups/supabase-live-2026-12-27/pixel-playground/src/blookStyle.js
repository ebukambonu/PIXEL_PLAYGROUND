export const DEFAULT_BLOOK_STYLE = {mode:'original',color:'#8dffbf',glow:false};
export function validBlookStyle(style) {
  return style && typeof style==='object' && !Array.isArray(style) && Object.keys(style).every(k=>['mode','color','glow'].includes(k)) && ['original','tint','rainbow'].includes(style.mode) && /^#[0-9a-f]{6}$/i.test(style.color) && typeof style.glow==='boolean';
}
export function colorHue(hex) {
  if(typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex))return 0;
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255),hi=Math.max(r,g,b),lo=Math.min(r,g,b),d=hi-lo;
  if(!d)return 0;
  return ((hi===r?(g-b)/d+(g<b?6:0):hi===g?(b-r)/d+2:(r-g)/d+4)*60);
}
