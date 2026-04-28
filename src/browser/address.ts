import path from "node:path";
import { createLocalServer, isLocalFile } from "./local-file-server.js";

export type LocalServerResponse = {
  origin: string;
  close: () => Promise<void>;
};

export type ResolvedAddress = {
  server: LocalServerResponse | undefined;
  url: string;
};

export async function resolveAddress(input: string, cwd: string): Promise<ResolvedAddress> {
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
