//! Cold start for aria2 1.37. A bootstrap router can answer ping/find_node
//! but not get_peers. Give aria2 actual routing contacts before the first lookup.
use serde::Deserialize;
use std::io::{self, Write};
use std::net::{Ipv4Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const ROUTERS: [&str; 3] = [
    "router.bittorrent.com",
    "router.utorrent.com",
    "dht.transmissionbt.com",
];
const BUDGET: Duration = Duration::from_millis(1600);
const HEADER: [u8; 8] = [0xa1, 0xa2, 2, 0, 0, 0, 0, 3];
type Node = [u8; 26];

#[derive(Deserialize)]
struct Packet {
    t: serde_bytes::ByteBuf,
    y: serde_bytes::ByteBuf,
    r: Reply,
}
#[derive(Deserialize)]
struct Reply {
    id: serde_bytes::ByteBuf,
    nodes: serde_bytes::ByteBuf,
}

fn public(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_documentation()
        || a == 0
        || a >= 224
        || (a == 100 && (64..=127).contains(&b))
        || (a == 198 && (18..=19).contains(&b))
        || (a == 192 && b == 0 && c == 0))
}

fn decode(data: &[u8], transaction: &[u8; 4]) -> Option<Vec<Node>> {
    let reply: Packet = serde_bencode::from_bytes(data).ok()?;
    if reply.t.as_ref() != transaction
        || reply.y.as_ref() != b"r"
        || reply.r.id.len() != 20
        || !reply.r.nodes.chunks_exact(26).remainder().is_empty()
    {
        return None;
    }
    Some(
        reply
            .r
            .nodes
            .chunks_exact(26)
            .filter_map(|raw| {
                let ip = Ipv4Addr::new(raw[20], raw[21], raw[22], raw[23]);
                let port = u16::from_be_bytes([raw[24], raw[25]]);
                if !public(ip) || port < 1024 || raw[..20] == [0; 20] {
                    return None;
                }
                raw.try_into().ok()
            })
            .take(8)
            .collect(),
    )
}

// BEP 5 find_node only; neither the request nor the cache contains an info hash.
fn discover(host: &str, id: &[u8; 20], deadline: Instant) -> Option<Vec<Node>> {
    let remote = (host, 6881)
        .to_socket_addrs()
        .ok()?
        .find(|s| matches!(s, SocketAddr::V4(v) if public(*v.ip())))?;
    lookup(remote, id, deadline)
}

fn lookup(remote: SocketAddr, id: &[u8; 20], deadline: Instant) -> Option<Vec<Node>> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect(remote).ok()?;
    socket
        .set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?))
        .ok()?;
    let tx: [u8; 4] = rand::random();
    let mut query = b"d1:ad2:id20:".to_vec();
    query.extend(id);
    query.extend(b"6:target20:");
    query.extend(id);
    query.extend(b"e1:q9:find_node1:t4:");
    query.extend(tx);
    query.extend(b"1:y1:qe");
    socket.send(&query).ok()?;
    let mut data = [0; 2048];
    let len = socket.recv(&mut data).ok()?;
    decode(&data[..len], &tx)
}

// aria2 release-1.37.0 src/DHTRoutingTableSerializer.cc: v3 IPv4 records.
// Keep this cache separate from the user's standalone aria2 and other channels.
fn write_table(path: &Path, id: &[u8; 20], nodes: &[Node]) -> io::Result<()> {
    let mut table =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    let mut header = [0; 56];
    header[..8].copy_from_slice(&HEADER);
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    header[8..16].copy_from_slice(&time.as_secs().to_be_bytes());
    header[24..44].copy_from_slice(id);
    header[48..52].copy_from_slice(&(nodes.len() as u32).to_be_bytes());
    table.write_all(&header)?;
    for node in nodes {
        let mut record = [0; 56];
        record[0] = 6;
        record[8..14].copy_from_slice(&node[20..]);
        record[32..52].copy_from_slice(&node[..20]);
        table.write_all(&record)?;
    }
    table.persist(path)?;
    Ok(())
}

fn warm(path: &Path) -> bool {
    use std::io::Read;
    let mut header = [0; 56];
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    if file.read_exact(&mut header).is_err() || header[..8] != HEADER {
        return false;
    }
    let count = u32::from_be_bytes(header[48..52].try_into().unwrap());
    let saved = u64::from_be_bytes(header[8..16].try_into().unwrap());
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    count >= 4
        && now.saturating_sub(saved) < 24 * 3600
        && file
            .metadata()
            .is_ok_and(|m| m.len() == 56 * (1 + u64::from(count)))
}

pub struct Bootstrap {
    pub(super) path: PathBuf,
    pending: Option<Pending>,
    finished: bool,
}

struct Pending {
    replies: Receiver<Vec<Node>>,
    deadline: Instant,
    id: [u8; 20],
    nodes: Vec<Node>,
}

impl Bootstrap {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            pending: None,
            finished: false,
        }
    }

    // Poll on queue ticks; never wait for DNS or UDP on the worker or a UI command.
    pub fn ready(&mut self) -> bool {
        if self.finished {
            return true;
        }
        if self.pending.is_none() {
            if warm(&self.path) {
                self.finished = true;
                return true;
            }
            let id = rand::random();
            let (send, recv) = mpsc::channel();
            let deadline = Instant::now() + BUDGET;
            for host in ROUTERS {
                let sender = send.clone();
                let _ = std::thread::Builder::new().spawn(move || {
                    if let Some(nodes) = discover(host, &id, deadline) {
                        let _ = sender.send(nodes);
                    }
                });
            }
            self.pending = Some(Pending {
                replies: recv,
                deadline,
                id,
                nodes: vec![],
            });
        }
        let Pending {
            replies,
            deadline,
            id,
            nodes,
        } = self.pending.as_mut().unwrap();
        loop {
            match replies.try_recv() {
                Ok(found) => {
                    for node in found {
                        if !nodes
                            .iter()
                            .any(|n| n[20..24] == node[20..24] || n[..20] == node[..20])
                        {
                            nodes.push(node);
                        }
                    }
                }
                Err(mpsc::TryRecvError::Empty) if nodes.len() < 4 && Instant::now() < *deadline => {
                    return false
                }
                Err(_) => break,
            }
        }
        if !nodes.is_empty() {
            let _ = write_table(&self.path, id, nodes);
        }
        self.pending = None;
        self.finished = true;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires loopback DHT and seeder: node scripts/test-engine.cjs"]
    fn real_transfers_without_tracker() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let port: u16 = std::env::var("VL_ROUTER_PORT").unwrap().parse().unwrap();
        let remote_id = STANDARD
            .decode(std::env::var("VL_ROUTER_ID").unwrap())
            .unwrap();
        let mut router = [0; 26];
        router[..20].copy_from_slice(&remote_id);
        router[20..24].copy_from_slice(&Ipv4Addr::LOCALHOST.octets());
        router[24..].copy_from_slice(&port.to_be_bytes());
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join("dht-v3.dat");
        write_table(&cache, &rand::random(), &[router]).unwrap();
        let magnet = std::env::var("VL_MAGNET").unwrap();
        let mut cmd = std::process::Command::new(crate::aria::binary().unwrap());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let result = cmd
            .current_dir(dir.path())
            .args([
                "--no-conf",
                "--enable-dht=true",
                "--enable-dht6=false",
                "--disable-ipv6=true",
                "--enable-peer-exchange=false",
                "--bt-enable-lpd=false",
                "--bt-exclude-tracker=*",
                "--dht-file-path=dht-v3.dat",
                "--seed-time=0",
                "--stop=35",
                "--console-log-level=warn",
                magnet.split('&').next().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "trackerless magnet: {:?}",
            result.status
        );
        let source = PathBuf::from(std::env::var("VL_SOURCE").unwrap());
        assert!(
            std::fs::read(dir.path().join("payload.bin")).unwrap()
                == std::fs::read(source.join("payload.bin")).unwrap()
        );
    }

    fn node(ip: [u8; 4]) -> Node {
        let mut n = [ip[3]; 26];
        n[20..24].copy_from_slice(&ip);
        n[24..].copy_from_slice(&6881u16.to_be_bytes());
        n
    }

    fn reply(tx: &[u8], data: &[u8]) -> Vec<u8> {
        let mut res =
            format!("d1:rd2:id20:012345678901234567895:nodes{}:", data.len()).into_bytes();
        res.extend(data);
        res.extend(b"e1:t4:");
        res.extend(tx);
        res.extend(b"1:y1:re");
        res
    }

    #[test]
    fn loopback_find_node_and_filtering() {
        let server = UdpSocket::bind("127.0.0.1:0").unwrap();
        server
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let addr = server.local_addr().unwrap();
        let peer = node([11, 22, 33, 44]);
        let handle = std::thread::spawn(move || {
            let mut query = [0; 512];
            let (n, sender) = server.recv_from(&mut query).unwrap();
            let request = &query[..n];
            assert!(request.windows(9).any(|s| s == b"find_node"));
            assert!(!request.windows(9).any(|s| s == b"info_hash"));
            let tx = &request[n - 11..n - 7];
            let nodes = [
                peer,
                node([127, 0, 0, 1]),
                node([10, 1, 1, 3]),
                node([169, 254, 1, 4]),
            ]
            .concat();
            let response = reply(tx, &nodes);
            server.send_to(&response, sender).unwrap();
        });
        let result = lookup(addr, &[7; 20], Instant::now() + Duration::from_secs(3));
        handle.join().unwrap();
        assert_eq!(result, Some(vec![peer]));
        assert!(decode(&reply(b"abcd", &peer), b"dcba").is_none());
        assert!(decode(&reply(b"abcd", &peer[..25]), b"abcd").is_none());
    }

    #[test]
    fn keep_valid_cache_and_fall_back_on_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dht-v3.dat");
        let (sender, replies) = mpsc::channel();
        let id = [17; 20];
        let mut boot = Bootstrap::new(path.clone());
        boot.pending = Some(Pending {
            replies,
            deadline: Instant::now() + BUDGET,
            id,
            nodes: vec![],
        });
        let first = node([11, 22, 33, 44]);
        sender.send(vec![first, first]).unwrap();
        assert!(!boot.ready());
        sender
            .send((45..48).map(|i| node([11, 22, 33, i])).collect())
            .unwrap();
        assert!(boot.ready());
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[48..52], &4u32.to_be_bytes());
        assert_eq!(&bytes[64..70], &first[20..]);
        assert_eq!(&bytes[88..108], &first[..20]);
        assert!(Bootstrap::new(path.clone()).ready());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        write_table(&path, &id, &[]).unwrap();
        assert!(!warm(&path));
        let (_pending, replies) = mpsc::channel();
        let mut timeout = Bootstrap::new(path.clone());
        timeout.pending = Some(Pending {
            replies,
            deadline: Instant::now(),
            id,
            nodes: vec![],
        });
        assert!(timeout.ready());
        assert!(timeout.finished);
        assert_eq!(std::fs::read(path).unwrap().len(), 56);
    }
}
