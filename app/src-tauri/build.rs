fn main() {
    // lua51.dll (PoB's LuaJIT) is delay-loaded: the app first tells Windows about the
    // engine/runtime folder (see engine::Engine::start), then the first Lua call loads it.
    #[cfg(windows)]
    {
        println!("cargo:rustc-link-arg=/DELAYLOAD:lua51.dll");
        println!("cargo:rustc-link-lib=delayimp");
    }
    tauri_build::build()
}
