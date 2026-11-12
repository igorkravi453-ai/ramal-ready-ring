# Softphone desktop (.exe)

Requisitos no Windows: Rust (rustup), Bun, WebView2 e Visual Studio Build Tools.

    bun install
    bun add -d @tauri-apps/cli
    bunx tauri build

O instalador sai em `src-tauri/target/release/bundle/`.

Próximo passo: integrar o PJSIP (mesma biblioteca do MicroSIP) em `src/main.rs`
para registrar via UDP 5060 sem precisar de WebRTC no Issabel.
