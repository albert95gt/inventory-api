import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb, runMigrations } from "./db/client.js";

const config = loadConfig();
const db = createDb(config.databasePath);

const migrated = runMigrations(db);
if (!migrated) {
  console.log("No migrations found, skipping migration step.");
}

const app = createApp(db, {
  cookieSecure: config.cookieSecure,
  trustProxy: config.trustProxy,
});
app.listen(config.port, () => {
  console.log(`Server listening on port ${config.port}`);
});
