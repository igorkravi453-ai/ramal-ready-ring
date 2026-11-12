// Copies the SPA shell to index.html so Tauri can load the app offline from dist/client.
import { copyFileSync, existsSync } from "node:fs";
const shell = "dist/client/_shell.html";
if (!existsSync(shell)) throw new Error("Rode o build com TAURI_BUILD=1 primeiro");
copyFileSync(shell, "dist/client/index.html");
console.log("index.html pronto para o Tauri");
