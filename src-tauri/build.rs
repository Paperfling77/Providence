fn main() {
    // Rebuild when the app icons change (they're embedded into the .exe and the window).
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
