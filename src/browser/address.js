import path from "node:path";
import { createLocalServer, isLocalFile } from "./local-file-server.js";

/**
 * @typedef {object} LocalServerResponse
 * @property {string} origin Local HTTP origin used to serve a file directory.
 * @property {() => Promise<void>} close Stops the local HTTP server.
 *
 * @typedef {object} ResolvedAddress
 * @property {string} url URL that Playwright can navigate to.
 * @property {LocalServerResponse|undefined} server Local server opened for a file address, if any.
 */

/**
 * @param {string} input
 * @param {string} cwd
 * @returns {Promise<ResolvedAddress>}
 */
export async function resolveAddress(input, cwd) {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("address is empty");
  }

  if (await isLocalFile(trimmed, cwd)) {
    const absolutePath = path.resolve(cwd, trimmed);
    const server = await createLocalServer(path.dirname(absolutePath));
    return {
      server,
      url: `${server.origin}/${encodeURIComponent(path.basename(absolutePath))}`,
    };
  }

  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) {
    return { server: undefined, url: trimmed };
  }

  if (trimmed.includes(" ")) {
    return {
      server: undefined,
      url: `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`,
    };
  }

  return { server: undefined, url: `https://${trimmed}` };
}
