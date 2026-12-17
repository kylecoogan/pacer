'use strict';
// A provider's own weekly boundary is independent of the daily budget and short limits.
const {weeklyBoundary}=require('./reading-history.js');
function create(){
 const attempted=new Map();
 return function due(provider,now){
  const end=weeklyBoundary(provider),c=provider.collection;
  if(!Number.isFinite(end)||now<end||attempted.get(provider.name)===end)return false;
  if(!c||c.actionRequired||['paused','offline','refreshing'].includes(c.state))return false;
  attempted.set(provider.name,end);
  return true;
 };
}
module.exports={create,weeklyBoundary};
