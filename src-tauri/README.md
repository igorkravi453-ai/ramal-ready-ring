# Softphone desktop (.exe)

## O que instalar no PC Windows (uma vez)
1. Rust: https://rustup.rs
2. Bun: https://bun.sh
3. Visual Studio Build Tools com "Desenvolvimento para desktop com C++"
4. WebView2 (já vem no Windows 10/11)

## Gerar o instalador
Na pasta do projeto:

    bun install
    bun run tauri build

O instalador sai em `src-tauri/target/release/bundle/nsis/` (setup .exe) e `.../msi/`.

Para testar sem gerar instalador: `bun run tauri dev`.

## Conexão com o Issabel
Nesta versão o app usa o mesmo motor da versão web (WebSocket/WebRTC, porta 8089 do Issabel).
O motor nativo UDP 5060 (PJSIP, igual ao MicroSIP) é o próximo passo em `src/main.rs`.
