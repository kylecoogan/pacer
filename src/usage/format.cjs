(function(root){
function countdown(reset,now=Date.now()){const left=Date.parse(reset)-now;if(!Number.isFinite(left)||left<=0)return 'waiting';const minutes=Math.ceil(left/60000),days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60;return days?days+'d '+hours+'h':hours?hours+'h '+String(mins).padStart(2,'0')+'m':minutes+'m';}
function amount(v){if(typeof v!=='number'||!Number.isFinite(v))return '—';return (Math.abs(v)<.005?0:v).toFixed(2);}
function used(v){if(typeof v!=='number'||!Number.isFinite(v)||v<0)return '-';return v<.005?'0':'\u2212'+v.toFixed(2);}
const api={countdown,amount,used};if(typeof module==='object')module.exports=api;else root.stripFormat=api;

})(typeof window==='object'?window:globalThis);
