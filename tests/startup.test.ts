import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createDb, runMigrations, type Db } from "../src/db/client.js";

function writeMigration(folder: string, tag: string, sqlText: string): void {
  fs.mkdirSync(path.join(folder, "meta"), { recursive: true });
  const journal = {
    version: "7",
    dialect: "sqlite",
    entries: [
      { idx: 0, version: "6", when: Date.now(), tag, breakpoints: true },
    ],
  };
  fs.writeFileSync(
    path.join(folder, "meta", "_journal.json"),
    JSON.stringify(journal),
  );
  fs.writeFileSync(path.join(folder, `${tag}.sql`), sqlText);
}

function tableNames(db: Db): string[] {
  return db.$client
    .prepare(
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '__drizzle%'",
    )
    .all()
    .map((row) => (row as { name: string }).name);
}

describe("startup", () => {
  let tmpDir: string;
  let db: Db;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inventory-api-"));
    db = createDb(":memory:");
  });

  afterEach(() => {
    db.$client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("starts without migrations and tables, and GET /health returns 200", async () => {
    const migrated = runMigrations(db, tmpDir);

    expect(migrated).toBe(false);
    expect(tableNames(db)).toEqual([]);
    const res = await request(createApp(db)).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("starts when the migrations folder does not exist", () => {
    expect(runMigrations(db, path.join(tmpDir, "missing"))).toBe(false);
  });

  it("applies existing migrations", () => {
    writeMigration(
      tmpDir,
      "0000_init",
      "CREATE TABLE example (id integer PRIMARY KEY);",
    );

    const migrated = runMigrations(db, tmpDir);

    expect(migrated).toBe(true);
    expect(tableNames(db)).toEqual(["example"]);
  });

  it("does not hide errors from existing migrations", () => {
    writeMigration(tmpDir, "0000_broken", "CREATE TABLE broken (;");

    expect(() => runMigrations(db, tmpDir)).toThrow();
  });
});
