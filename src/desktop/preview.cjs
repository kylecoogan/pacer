const base = require('./identity.cjs');
const APP_ID = 'Pacer.Desktop.Preview', APP_NAME = 'Pacer Preview';
exports.identity = {
  APP_ID, APP_NAME,
  details: (...args) => ({...base.details(...args), appId: APP_ID, relaunchDisplayName: APP_NAME}),
  shortcut: (...args) => ({...base.shortcut(...args), appUserModelId: APP_ID})
};
exports.defaults = {fullscreen: {active: true, theme: 'dark'}};
