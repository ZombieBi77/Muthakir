fn main() {
    let exe = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/release/muthakir.exe");
    println!("cargo:rerun-if-changed={}", exe.display());
    if !exe.exists() {
        panic!("Build the app first: cargo build --release -p muthakir (missing {})", exe.display());
    }
    tauri_build::build()
}
