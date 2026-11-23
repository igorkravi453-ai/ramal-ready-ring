// Deixa o app estático em .output/public/index.html para o Tauri.
// Sempre usa a saída MAIS NOVA do build (dist/client ou .output/public), para nunca empacotar código antigo.
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
const out = ".output/public";
const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0);
const distShell = mtime("dist/client/_shell.html");
const outShell = mtime(`${out}/_shell.html`);
if (distShell && distShell >= outShell) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync("dist/client", out, { recursive: true });
}
if (!existsSync(`${out}/_shell.html`)) throw new Error("Rode o build com TAURI_BUILD=1 primeiro");
if (Date.now() - statSync(`${out}/_shell.html`).mtimeMs > 30 * 60_000) throw new Error("Build antigo encontrado: apague as pastas dist e .output e rode de novo");
copyFileSync(`${out}/_shell.html`, `${out}/index.html`);
console.log("index.html pronto para o Tauri");
