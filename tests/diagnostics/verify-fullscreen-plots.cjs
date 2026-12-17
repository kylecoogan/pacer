'use strict';
// Keep the existing diagnostic entry point on the current presentation/weighting checks.
module.exports=async context=>{const report=await require('./verify-allowance-bars.cjs')(context);context.fs.writeFileSync(context.path.join(context.data,'FULLSCREEN-PLOTS-VERIFICATION.json'),JSON.stringify(report,null,2));return report;};
