#!/usr/bin/env node
import { runCli } from "../cli/index.js";
import { errorMessage } from "../utils.js";

runCli(process.argv.slice(2)).catch((error) => {
  console.error(`term-browser: ${errorMessage(error)}`);
  process.exitCode = 1;
});
