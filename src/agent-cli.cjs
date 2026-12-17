#!/usr/bin/env node
'use strict';
// Existing Claude Code hooks and macOS launchers use this absolute entry point.
// Keep it stable across updates without rewriting the user's profile.
try {
  process.exitCode = require('./agents/agent-cli.cjs').main(process.argv.slice(2));
} catch (error) {
  if (process.argv[2] !== 'hook') {
    console.error(error.message);
    process.exitCode = 2;
  }
}
