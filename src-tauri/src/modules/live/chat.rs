//! The public chat of a Twitch channel, read without an account. Nothing is ever written to it.
use super::recording::Recording;
use std::{
    io::{BufRead, BufReader, ErrorKind, Write},
    net::{TcpStream, ToSocketAddrs},
    sync::Arc,
    time::Duration,
};
pub const SERVER: &str = "irc.chat.twitch.tv:6667";
/// Who wrote what, from one line of the server.
pub fn message(line: &str) -> Option<(&str, &str)> {
    let (from, rest) = line.strip_prefix(':')?.split_once(' ')?;
    let text = rest.strip_prefix("PRIVMSG #")?.split_once(" :")?.1;
    Some((from.split('!').next()?, text.trim_end()))
}
fn listen(server: &str, channel: &str, rec: &Recording) -> std::io::Result<()> {
    let address = server
        .to_socket_addrs()?
        .next()
        .ok_or(ErrorKind::NotFound)?;
    let mut out = TcpStream::connect_timeout(&address, Duration::from_secs(10))?;
    out.set_read_timeout(Some(Duration::from_secs(1)))?;
    out.set_write_timeout(Some(Duration::from_secs(5)))?;
    // Twitch lets anybody read under a name like this one.
    let nick = format!("justinfan{}", 10_000 + rand::random::<u32>() % 80_000);
    write!(out, "NICK {nick}\r\nJOIN #{channel}\r\n")?;
    let mut lines = BufReader::new(out.try_clone()?);
    let mut line = Vec::new();
    while !rec.over() {
        match lines.read_until(b'\n', &mut line) {
            Ok(0) => return Ok(()),
            Ok(_) => {}
            // A pause can fall inside a line, whose beginning is kept.
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                if line.len() > 20_000 {
                    line.clear();
                }
                continue;
            }
            Err(e) => return Err(e),
        }
        let text = String::from_utf8_lossy(&line);
        if let Some(rest) = text.strip_prefix("PING") {
            write!(out, "PONG{}\r\n", rest.trim_end())?;
        } else if let Some((who, said)) = message(&text) {
            rec.heard(who, said);
        }
        line.clear();
    }
    Ok(())
}
/// Follow a channel for as long as it is recorded. Without chat, sound alone finds the moments.
pub fn follow(server: String, rec: Arc<Recording>) {
    std::thread::spawn(move || {
        while !rec.over() {
            let _ = listen(&server, &rec.source.id, &rec);
            for _ in 0..10 {
                if rec.over() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    });
}
