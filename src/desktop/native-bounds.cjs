'use strict';
// Windows can round a restored DIP rectangle by one DIP on a scaled monitor.
// Retain the saved logical rectangle across that rounding; explicit user moves
// and resizes bypass this tolerance.
function near(actual,saved){return !!actual&&!!saved&&['x','y','width','height'].every(key=>Number.isFinite(actual[key])&&Number.isFinite(saved[key])&&Math.abs(actual[key]-saved[key])<=1);}
function restore(actual,saved){return near(actual,saved)?{...saved}:{...actual};}
module.exports={near,restore};
