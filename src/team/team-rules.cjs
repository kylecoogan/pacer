'use strict';
// What counts as a member name and a team server address, for the command, the app and the Settings page.
// The Settings page is bundled for the browser, so keep Node built-ins out of this file. The sync server deploys
// on its own with its own copy of the name rule; tests/settings/team-rules.test.cjs checks that they agree.
const memberPattern=/^[a-z0-9_-]{1,64}$/;
// Member names are case-insensitive where people type them and stored in lowercase.
function memberName(text){
 const name=typeof text==='string'?text.trim().toLowerCase():'';
 if(!memberPattern.test(name))throw Error('Member names use 1 to 64 letters, digits, "_" or "-", with no dots.');
 return name;
}
function invalid(message){const e=Error(message);e.code='invalid';return e}
// The address without a trailing slash. Only a server on this computer may use http.
function checkServer(server){
 let url;
 try{url=new URL(server)}catch{throw invalid('The team server address is not a valid URL.')}
 const loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))throw invalid('The team server address must use https.');
 if(url.username||url.password||url.search||url.hash)throw invalid('The team server address must not include a user name, query or fragment.');
 return url.origin+url.pathname.replace(/\/+$/,'');
}
module.exports={memberName,checkServer};
