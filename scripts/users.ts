// SIGNAL user management CLI: Postgres when DATABASE_URL is set, else local SQLite at
// $SIGNAL_DATA_DIR/signal.db (default data/signal.db).
//   npm run user:add -- --username X --role viewer|rm|supervisor|admin [--name "Display Name"] [--generate]
//   npm run user:export-env      prints SIGNAL_USERS JSON (salted scrypt hashes, never passwords)
//   npm run user:list
//   npm run user:demo            creates rm.demo (Relationship Manager), supervisor.demo (Branch Manager),
//                                viewer.demo (Marketing Head) and it.demo (IT Administrator) if missing, and gives
//                                the first two a demo portfolio / branch (synthetic demo bank: T. Mlambo, Harare Main)
// Passwords are typed at a hidden prompt (12+ characters) or generated and printed ONCE to this
// terminal. They are never written to disk or logged.
import {
  generatePassword,
  hashPassword,
  MIN_PASSWORD_LENGTH,
} from "../src/server/security/crypto.ts";
import { migrationsFromDisk } from "../src/server/db/migrate.ts";
import { PostgresSignalStore } from "../src/server/security/store-postgres.ts";
import {
  dbPath,
  ROLES,
  SqliteSignalStore,
  type Role,
  type SignalStore,
} from "../src/server/security/store.ts";

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? "") : undefined;
};
const has = (name: string) => argv.includes(`--${name}`);

function hiddenPrompt(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error("no terminal for a hidden prompt: use --generate"));
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (c === "\u0003") process.exit(130);
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on("data", onData);
  });
}

async function open(): Promise<SignalStore> {
  const url = process.env["DATABASE_URL"];
  if (url) return PostgresSignalStore.open(url, null, await migrationsFromDisk());
  return SqliteSignalStore.open(process.env["SIGNAL_DATA_DIR"] ? dbPath() : "data/signal.db");
}

async function add(username: string, role: Role, name: string, generate: boolean) {
  if (!/^[a-z0-9._-]{3,64}$/.test(username)) throw new Error("username: 3-64 of a-z 0-9 . _ -");
  if (!(ROLES as readonly string[]).includes(role))
    throw new Error(`role must be one of ${ROLES.join(", ")}`);
  const s = await open();
  try {
    if (await s.findUser(username)) throw new Error(`user ${username} already exists`);
    let password: string;
    if (generate) password = generatePassword();
    else {
      password = await hiddenPrompt(
        `Password for ${username} (min ${MIN_PASSWORD_LENGTH} characters): `,
      );
      if (password.length < MIN_PASSWORD_LENGTH)
        throw new Error(`password must have at least ${MIN_PASSWORD_LENGTH} characters`);
      if ((await hiddenPrompt("Repeat password: ")) !== password)
        throw new Error("passwords do not match");
    }
    const { salt, hash } = hashPassword(password);
    await s.createUser({ username, display_name: name, role, salt, hash });
    await s.appendAudit({
      user_id: null,
      username: "cli",
      role: null,
      ip_hash: "local-cli",
      event: "user_created",
      pid: null,
      details: JSON.stringify({ username, role }),
    });
    console.log(`Created ${username} (${role}).`);
    if (generate) console.log(`  Generated password (shown once, store it safely): ${password}`);
  } finally {
    await s.close();
  }
}

async function main() {
  if (cmd === "add") {
    const username = flag("username");
    const role = flag("role") as Role | undefined;
    if (!username || !role)
      throw new Error(
        "usage: npm run user:add -- --username X --role viewer|rm|supervisor|admin [--name N] [--generate]",
      );
    await add(username, role, flag("name") || username, has("generate"));
  } else if (cmd === "demo") {
    const s = await open();
    const existing = new Set((await s.listUsers()).map((u) => u.username));
    await s.close();
    const demo: [string, Role, string][] = [
      ["rm.demo", "rm", "Demo Relationship Manager"],
      ["supervisor.demo", "supervisor", "Demo Branch Manager"],
      ["viewer.demo", "viewer", "Demo Marketing Head"],
      ["it.demo", "admin", "Demo IT Administrator"],
      ["ho.demo", "executive", "Demo Head Office"],
    ];
    const todo = demo.filter(([u]) => !existing.has(u));
    if (!todo.length)
      return console.log(
        "Demo accounts already exist (passwords were shown when they were created).",
      );
    console.log("Credentials (change after demo):");
    for (const [u, r, n] of todo) await add(u, r, n, true);
    // demo scopes: a portfolio and a branch from the synthetic demo bank (IT can change them in Users)
    const s2 = await open();
    const scopes: Record<string, { branch: string | null; officer: string | null }> = {
      "rm.demo": { branch: "Harare Main", officer: "T. Mlambo" },
      "supervisor.demo": { branch: "Harare Main", officer: null },
    };
    for (const [u, sc] of Object.entries(scopes)) {
      const found = todo.some(([x]) => x === u) ? await s2.findUser(u) : null;
      if (found) await s2.putSetting(`user_scope:${found.id}`, JSON.stringify(sc));
    }
    await s2.close();
  } else if (cmd === "list") {
    const s = await open();
    for (const u of await s.listUsers())
      console.log(
        `${u.username}\t${u.role}\t${u.active ? "active" : "inactive"}\t${u.display_name}`,
      );
    await s.close();
  } else if (cmd === "export-env") {
    const s = await open();
    const rows = [];
    for (const u of (await s.listUsers()).filter((x) => x.active)) {
      const sec = (await s.findUser(u.username))!;
      rows.push({
        username: u.username,
        display_name: u.display_name,
        role: u.role,
        salt: sec.salt,
        hash: sec.hash,
      });
    }
    await s.close();
    console.log(JSON.stringify(rows));
  } else {
    throw new Error("commands: add | demo | list | export-env");
  }
}

main().catch((e) => {
  console.error(`error: ${(e as Error).message}`);
  process.exit(1);
});
