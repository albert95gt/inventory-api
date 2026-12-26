import { parentPort, workerData } from "node:worker_threads";
import { createDb } from "../src/db/client.js";
import type { ActorContext } from "../src/stock/actor.js";
import {
  InsufficientStockError,
  recordWriteOff,
} from "../src/stock/movements.js";

export interface WriteOffWorkerData {
  role: "holder" | "contender";
  databasePath: string;
  productId: number;
  quantity: number;
  actor: ActorContext;
  now: Date;
  /** Two Int32 flags, see HOLDER_PAUSED and CONTENDER_REFUSED. */
  flags: SharedArrayBuffer;
}

export interface WriteOffResult {
  outcome: "recorded" | "insufficient_stock";
  /** Contender only: error codes of its attempts while the holder was paused. */
  whilePaused: string[];
}

/** The holder has read the stock level and has not inserted yet. */
const HOLDER_PAUSED = 0;
/** The contender has made its attempts while the holder was paused. */
const CONTENDER_REFUSED = 1;

const data = workerData as WriteOffWorkerData;
const flags = new Int32Array(data.flags);
const db = createDb(data.databasePath);

/** Bounds every wait, so a lost flag fails the test instead of hanging it. */
const FLAG_TIMEOUT_MS = 5_000;

function raise(flag: number) {
  Atomics.store(flags, flag, 1);
  Atomics.notify(flags, flag);
}

function waitFor(flag: number) {
  if (Atomics.wait(flags, flag, 0, FLAG_TIMEOUT_MS) === "timed-out") {
    throw new Error(`Flag ${flag} was not raised in time.`);
  }
}

const writeOff = () =>
  recordWriteOff(
    db,
    data.productId,
    { quantity: data.quantity },
    data.actor,
    data.now,
  );

function codeOf(attempt: () => unknown): string {
  try {
    attempt();
    return "passed";
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
}

const whilePaused: string[] = [];
if (data.role === "holder") {
  // Stops the real write-off after its stock level read: before the insert,
  // or before a transaction that starts only after the read.
  let stockRead = false;
  const pause = () => {
    raise(HOLDER_PAUSED);
    waitFor(CONTENDER_REFUSED);
  };
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const transaction = client.transaction.bind(client);
  client.prepare = ((source: string) => {
    if (source.startsWith('insert into "stock_movements"')) pause();
    if (source.includes('from "products"')) stockRead = true;
    return prepare(source);
  }) as typeof client.prepare;
  client.transaction = ((fn: () => unknown) => {
    if (stockRead) pause();
    return transaction(fn);
  }) as typeof client.transaction;
} else {
  waitFor(HOLDER_PAUSED);
  db.$client.pragma("busy_timeout = 0");
  // Refused only if the holder took the write lock before it read the stock.
  whilePaused.push(
    codeOf(() => {
      db.$client.exec("BEGIN IMMEDIATE");
      db.$client.exec("ROLLBACK");
    }),
    codeOf(writeOff),
  );
  db.$client.pragma("busy_timeout = 5000");
  raise(CONTENDER_REFUSED);
}

let outcome: WriteOffResult["outcome"];
try {
  writeOff();
  outcome = "recorded";
} catch (error) {
  if (!(error instanceof InsufficientStockError)) throw error;
  outcome = "insufficient_stock";
} finally {
  db.$client.close();
}
parentPort!.postMessage({ outcome, whilePaused } satisfies WriteOffResult);
