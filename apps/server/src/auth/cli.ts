/**
 * bun run user:bootstrap   create the first admin interactively (password typed, never an argument)
 * bun run user:dev-admin   local only: test admin with a random password in state/DEV-CREDENTIALS.txt
 * bun run user:clear-passkeys <email>   lost device: removes the user's passkeys, password login works again
 */
import { randomBytes } from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../config.ts";
import { AuthStore } from "./store.ts";

const store = new AuthStore(join(ROOT, "state"));
const cmd = process.argv[2];

if (cmd === "dev-admin") {
  if ((Bun.env.AUDIT_CLUE_ENV ?? "local") !== "local") throw new Error("dev-admin is only for AUDIT_CLUE_ENV=local");
  const email = "dev-admin@example.org";
  if (store.userByEmail(email)) {
    console.log("dev admin exists; credentials in state/DEV-CREDENTIALS.txt");
  } else {
    const password = randomBytes(15).toString("base64url");
    store.createUser({ email, name: "Dev Admin", role: "admin", phone: "+490000000001", password, createdBy: "seed" });
    const out = join(ROOT, "state", "DEV-CREDENTIALS.txt");
    writeFileSync(out, `email=${email}\npassword=${password}\n`);
    chmodSync(out, 0o600);
    console.log(`dev admin created; credentials in ${out}`);
  }
} else if (cmd === "bootstrap") {
  if (store.activeAdmins() > 0 && !process.argv.includes("--force")) {
    console.log("An admin already exists. Create further users in the Users view (or pass --force).");
    process.exit(1);
  }
  const email = prompt("Admin email:")?.trim() ?? "";
  const name = prompt("Full name:")?.trim() ?? "";
  const phone = prompt("Mobile for 2FA (E.164, e.g. +4915112345678):")?.trim() ?? "";
  const password = prompt("Password (min. 12 characters, shown while typing; clear your terminal after):") ?? "";
  const user = store.createUser({ email, name, role: "admin", phone, password, createdBy: "bootstrap" });
  console.log(`Created admin ${user.email} (${user.user_id}), 2FA to ${user.phone_hint}.`);
} else if (cmd === "clear-passkeys") {
  const user = store.userByEmail(process.argv[3] ?? "");
  if (!user) throw new Error("usage: bun run user:clear-passkeys <email> (unknown user)");
  const n = store.deletePasskeys(user.user_id);
  store.log(user.user_id, user.email, "passkeys_cleared", "cli");
  console.log(`Removed ${n} passkey(s) of ${user.email}; password + code login works again.`);
} else {
  console.log("usage: bun run user:bootstrap | bun run user:dev-admin | bun run user:clear-passkeys <email>");
}
