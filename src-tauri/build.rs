fn main() {
    #[cfg(target_os = "macos")]
    {
        cc::Build::new()
            .file("src/host/player.m")
            .flag("-fobjc-arc")
            .compile("cutline_player");
        println!("cargo:rustc-link-lib=framework=WebKit");
        println!("cargo:rerun-if-changed=src/host/player.m");
    }
    {
        println!("cargo:rerun-if-changed=src/modules/export/infrastructure/title.m");
        if std::path::Path::new("src/modules/export/infrastructure/title.m").is_file() {
            cc::Build::new()
                .file("src/modules/export/infrastructure/title.m")
                .flag("-fobjc-arc")
                .compile("cutline_title");
            println!("cargo:rustc-link-lib=framework=AppKit");
        }
    }
    tauri_build::build()
}
