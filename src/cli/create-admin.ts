/**
 * Creates an admin: `npm run create-admin -- --username <name>`.
 * Runs migrations first and asks for the password twice without echo.
 * The password is never accepted as an argument (it would land in shell history).
 */
import { Writable } from "node:stream";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.js";
import { createDb, runMigrations } from "../db/client.js";
import { createAdmin } from "../employees/employees.js";
import { ValidationError } from "../validation.js";

async function promptPasswordTwice(): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error("Run this command in an interactive terminal.");
  }
  let muted = false;
  // readline echoes typed characters to its output; drop them while muted.
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const ask = async (prompt: string) => {
    process.stdout.write(prompt);
    muted = true;
    try {
      return await rl.question("");
    } finally {
      muted = false;
      process.stdout.write("\n");
    }
  };
  try {
    const first = await ask("Password: ");
    const second = await ask("Repeat password: ");
    if (first !== second) throw new Error("Passwords do not match.");
    return first;
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { username: { type: "string" } },
  });
  if (!values.username) {
    throw new Error("Usage: npm run create-admin -- --username <name>");
  }

  const config = loadConfig();
  const db = createDb(config.databasePath);
  try {
    runMigrations(db);
    const password = await promptPasswordTwice();
    const admin = await createAdmin(db, values.username, password);
    console.log(`Created admin "${admin.username}" (id ${admin.id}).`);
  } finally {
    db.$client.close();
  }
}

main().catch((err: unknown) => {
  if (err instanceof ValidationError) {
    for (const { field, message } of err.details) {
      console.error(`Invalid ${field}: ${message}.`);
    }
  } else if (err instanceof Error) {
    console.error(err.message);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
});
