import { createServer } from "./api/app.ts";

const server = createServer(8787);
console.log(`audit-clue API on ${server.url.href}`);
