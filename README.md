# LuauVM V7 Fortress — Rust/WASM Obfuscator & Roblox Runner

Luraph / Moonsec tarzı **Polimorfik VM**, **Mixed Boolean-Arithmetic (MBA)**, **Superoperators**, **Anti-Spy (Key Derivation)**, **Double VMify (VM²)**, **Rust + WebAssembly** çekirdeği ve **Web Worker** tabanlı (kasmayan) Roblox Studio Runner.

## Mimari & Özellikler
- **Rust + WebAssembly (`rust-core/src/lib.rs`)**: 5 çekirdek fonksiyon (`encrypt_vm_payload`, `base64_encode_custom`, `compute_vm_hash`, `encode_proto_instructions`, `shuffle_u8_array`) + `cargo test` birim testleri.
- **Polimorfik VM**: Her fonksiyon (`proto`) kendi benzersiz opcode anahtarına (`pOpSalt`) ve kayıt ofsetine (`pRegBias`) sahiptir.
- **MBA + Superoperators**: Bit düzeyinde MBA sayı gizleme (`(x ^ k) + 2*(x & k) - k`) ve jump-safe birleşik opcode'lar (`SUPER_GETG_LOADK`, `SUPER_LOADK_RET`).
- **4 Katmanlı Koruma**: Gizli Anti-Tamper (özel mesaj destekli), Anti-Hook (`debug.getinfo`), Anti-Dump (bellek temizleme) ve Anti-Spy (çalışma zamanı anahtar türetme).
- **Tam Özelleştirme**: Değişken ön eki (`varPrefix`, ör. `yazı` → `yazi_...`), 5 stil, uzunluk, sahte opcode/decoy sayısı, watermark, `.luau` dosya yükleme ve JSON profil dışa/içe aktarma.

## GitHub Pages Kurulumu
1. Tüm dosyaları (`.github`, `rust-core`, `src`, `tests`, `index.html`, `.nojekyll`) GitHub reponun ana dizinine yükle.
2. **Settings → Pages → Source** ayarını **GitHub Actions** seç.
3. Her push'ta GitHub Actions önce `cargo test`, ardından `wasm-pack build`, ardından `node tests/run_tests.js` çalıştırır ve siteyi otomatik yayınlar.
