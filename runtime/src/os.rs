//! What host/src/net.rs, which the browser version shares with the programs, needs of the machine: sockets, which are
//! WebSockets to a relay here (www/net.js), and time.
pub mod sock {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn js_net_open() -> i32;
        /// Bytes taken; below 0: an error of Linux
        fn js_net_send(h: i32, p: *const u8, n: usize) -> i32;
        fn js_net_recv(h: i32, p: *mut u8, n: usize, peek: i32) -> i32;
        /// What poll says; 0 while the connection is on its way
        fn js_net_ready(h: i32) -> i32;
        fn js_net_avail(h: i32) -> i32;
        fn js_net_error(h: i32) -> i32;
        fn js_net_shut(h: i32);
        fn js_net_close(h: i32);
        fn js_net_rang() -> i32;
    }
    /// The number that JavaScript gave to a connection; none for datagrams, and before there is a connection
    pub type Sock = &'static std::cell::Cell<i32>;
    type Addr = ([u8; 4], u16);
    /// The port that stands for the relay
    pub const RELAY: u16 = 9;
    fn sys(r: i32) -> Result<usize, i32> { if r < 0 { Err(-r) } else { Ok(r as usize) } }
    // (a few bytes for each socket, for as long as the app runs: the module goes with it)
    pub fn open(_udp: bool) -> Result<Sock, i32> { Ok(Box::leak(Box::new(std::cell::Cell::new(0)))) }
    /// Only the relay can be reached: it is told in the stream where to go.
    pub fn connect(s: Sock, to: Addr) -> Result<(), i32> { if to.1 != RELAY { return Err(111); } s.set(unsafe { js_net_open() }); Err(115) }
    pub fn part(_s: Sock) -> Result<(), i32> { Ok(()) }
    pub fn send(s: Sock, b: &[u8]) -> Result<usize, i32> { sys(unsafe { js_net_send(s.get(), b.as_ptr(), b.len()) }) }
    pub fn send_to(_s: Sock, _b: &[u8], _to: Addr) -> Result<usize, i32> { Err(101) }
    pub fn recv(s: Sock, b: &mut [u8], peek: bool) -> Result<(usize, Addr), i32> { if s.get() == 0 { return Err(11); } sys(unsafe { js_net_recv(s.get(), b.as_mut_ptr(), b.len(), peek as i32) }).map(|n| (n, ([0; 4], 0))) }
    pub fn ready(s: Sock) -> u16 { if s.get() == 0 { 4 } else { unsafe { js_net_ready(s.get()) as u16 } } }
    pub fn avail(s: Sock) -> usize { if s.get() == 0 { 0 } else { unsafe { js_net_avail(s.get()) as usize } } }
    pub fn connected(s: Sock) -> Option<i32> { if ready(s) == 0 { None } else { Some(unsafe { js_net_error(s.get()) }) } }
    pub fn name(s: Sock) -> Addr { ([127, 0, 0, 1], 32768 + s.get() as u16 % 28000) }
    pub fn shut(s: Sock, how: i32) { if s.get() != 0 && how != 0 { unsafe { js_net_shut(s.get()) } } }
    pub fn close(s: Sock) { if s.get() != 0 { unsafe { js_net_close(s.get()) } } }
    pub fn rang() -> bool { unsafe { js_net_rang() != 0 } }
    // names stay names on their way to the relay
    pub fn lookup(_h: &str, done: impl FnOnce(Vec<Vec<u8>>)) { done(vec![]) }
    pub fn answers() {}
    pub fn resolvers() -> Vec<[u8; 4]> { vec![] }
    pub fn resolve(_h: &str) -> Vec<Vec<u8>> { vec![vec![127, 0, 0, 1]] }
}
pub mod time {
    use std::time::Duration;
    #[derive(Clone, Copy)]
    pub struct Instant(f64);
    impl Instant { pub fn now() -> Instant { Instant(unsafe { crate::js_now() }) } pub fn elapsed(&self) -> Duration { Duration::from_secs_f64((Instant::now().0 - self.0).max(0.) / 1e3) } }
    pub struct SystemTime;
    pub const UNIX_EPOCH: SystemTime = SystemTime;
    impl SystemTime { pub fn now() -> SystemTime { SystemTime } pub fn duration_since(&self, _: SystemTime) -> Result<Duration, ()> { Ok(Duration::from_secs_f64(unsafe { crate::js_wall() } / 1e3)) } }
}
