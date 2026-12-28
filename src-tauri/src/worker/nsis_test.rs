use super::*;
use std::io::Write;
use std::net::{TcpListener, TcpStream};

// Hold a loopback response open mid-transfer while the installer requests exit.
fn start_transfer(store: &QueueStore, worker: &mut Worker, root: &Path) -> TcpStream {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    server.set_nonblocking(true).unwrap();
    insert_tasks(
        store,
        vec![format!(
            "http://{}/example.bin",
            server.local_addr().unwrap()
        )],
        root.display().to_string(),
        aria::Options::default(),
    )
    .unwrap();
    store.runtime.lock().unwrap().is_running = true;
    tick(store, worker, |_| {});
    let mut stream = (0..100)
        .find_map(|_| {
            thread::sleep(Duration::from_millis(30));
            server.accept().ok().map(|(s, _)| s)
        })
        .expect("no loopback request");
    stream
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4194304\r\n\r\n")
        .unwrap();
    stream.write_all(&vec![42; 524288]).unwrap();
    for _ in 0..100 {
        thread::sleep(Duration::from_millis(50));
        tick(store, worker, |_| {});
        if store.runtime.lock().unwrap().items[0].progress > 0. {
            return stream;
        }
    }
    panic!("expected an active partial download");
}

#[test]
#[ignore = "requires VL_MAKENSIS and VOODOO_ARIA2C"]
fn nsis_shutdown() {
    use std::fs;
    use std::os::windows::{fs::OpenOptionsExt, process::CommandExt};
    use std::process::Command;
    let dir = tempfile::Builder::new()
        .prefix("VL тест ")
        .tempdir()
        .unwrap();
    let root = dir.path();
    for file in ["probe.nsi", "shutdown.nsh"] {
        fs::copy(Path::new("windows").join(file), root.join(file)).unwrap();
    }
    assert!(Command::new(std::env::var_os("VL_MAKENSIS").unwrap())
        .creation_flags(0x08000000)
        .current_dir(root)
        .args(["/V2", "probe.nsi"])
        .status()
        .unwrap()
        .success());
    let passed = root.join("passed");
    let launch = || {
        assert!(!passed.exists());
        Command::new(root.join("probe.exe"))
            .creation_flags(0x08000000)
            .current_dir(root)
            .arg("/S")
            .spawn()
            .unwrap()
    };
    // Fresh install with no existing files.
    assert!(launch().wait().unwrap().success());
    fs::remove_file(&passed).unwrap();
    let app = root.join("fixture.exe");
    let bin = root.join("voodoo-aria2c.exe");
    fs::write(&app, b"old app").unwrap();
    fs::copy(aria::binary().unwrap(), &bin).unwrap();
    let lock = |p: &Path| {
        fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(p)
            .unwrap()
    };
    // Older app, engine or uninstaller held by a third party.
    let uninstaller = root.join("uninstall.exe");
    fs::write(&uninstaller, b"old uninstaller").unwrap();
    for path in [&app, &bin, &uninstaller] {
        let _held = lock(path);
        assert!(!launch().wait().unwrap().success());
        assert!(!passed.exists());
    }
    assert_eq!(fs::read(&app).unwrap(), b"old app");
    // /UPDATE may start before the old process has fully exited.
    let held = lock(&app);
    let mut probe = launch();
    thread::sleep(Duration::from_millis(350));
    assert!(!passed.exists());
    drop(held);
    assert!(probe.wait().unwrap().success());
    fs::remove_file(&passed).unwrap();

    let mut worker = Worker {
        rpc: Some(Aria::spawn(&bin, true).unwrap()),
        ..Default::default()
    };
    // A real running engine must also block legacy installs without an event.
    assert!(!launch().wait().unwrap().success());
    assert!(worker.rpc.as_mut().unwrap().healthy());
    let signal = setup::Shutdown::for_exe(&app).unwrap();
    let other = setup::Shutdown::for_exe(&root.join("portable/fixture.exe")).unwrap();
    // Missing acknowledgement must block even if both EXEs are writable.
    assert!(!launch().wait().unwrap().success());
    assert!(!passed.exists());
    let store = QueueStore::default();
    let session = root.join("queue.json");
    store.disk.set(session.clone()).unwrap();
    let _transfer = start_transfer(&store, &mut worker, root);
    let mut unrelated = Aria::spawn(&aria::binary().unwrap(), true).unwrap();
    let mut probe = launch();
    for _ in 0..100 {
        if signal.requested() {
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    assert!(signal.requested());
    assert!(!other.requested());
    assert!(!launch().wait().unwrap().success(), "concurrent setup");
    assert!(finish(worker, &store));
    let mut restored = session::decode(&fs::read(session).unwrap()).unwrap();
    assert!(restored.is_paused);
    assert_eq!(restored.items[0].status, "Queued");
    assert!(restored.items[0].progress > 0.);
    let stage = files::stage(&mut restored.items[0]).unwrap();
    assert!(stage.join("example.bin.aria2").is_file());
    assert!(!passed.exists());
    signal.confirm();
    assert!(probe.wait().unwrap().success());
    assert!(passed.exists());
    assert!(!signal.requested());
    assert!(unrelated.healthy());
    assert!(unrelated.shutdown());
}
