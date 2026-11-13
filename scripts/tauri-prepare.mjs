// Deixa o app estático em .output/public/index.html para o Tauri (o build pode sair em dist/client ou .output/public).
import { copyFileSync, cpSync, existsSync, mkdirSync } from "node:fs";
const out = ".output/public";
if (!existsSync(`${out}/_shell.html`) && existsSync("dist/client/_shell.html")) {
  mkdirSync(out, { recursive: true });
  cpSync("dist/client", out, { recursive: true });
}
if (!existsSync(`${out}/_shell.html`)) throw new Error("Rode o build com TAURI_BUILD=1 primeiro");
copyFileSync(`${out}/_shell.html`, `${out}/index.html`);
console.log("index.html pronto para o Tauri");
