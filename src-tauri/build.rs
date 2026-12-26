fn main() {
    println!("cargo:rerun-if-changed=src/host/stage.m");
    cc::Build::new()
        .file("src/host/stage.m")
        .flag("-fobjc-arc")
        .compile("cutline_stage");
    println!("cargo:rustc-link-lib=framework=WebKit");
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
