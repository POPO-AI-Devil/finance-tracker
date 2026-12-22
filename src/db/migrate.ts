import { getDb, getDbFilePath, runMigrations, ensurePresetCategories } from "./index";

function main() {
  const db = getDb();
  runMigrations(db);
  ensurePresetCategories(db);
  console.log(`Database migrated and ready at: ${getDbFilePath()}`);
}

main();
