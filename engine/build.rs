//! Core ML is spoken to in its own language.
fn main() {
    println!("cargo:rerun-if-changed=src/object/model.m");
    cc::Build::new()
        .file("src/object/model.m")
        .flag("-fobjc-arc")
        .flag("-Wno-unused-parameter")
        .compile("cutline_object");
    for framework in ["Foundation", "CoreML", "CoreVideo"] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
}
