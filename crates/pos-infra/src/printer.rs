//! ESC/POS thermal receipt printing over TCP (network printers,
//! typically port 9100). Runs in the backend worker — never on the
//! UI thread.
//!
//! Text is ASCII-folded before encoding so accents render correctly
//! on every printer codepage (PC437/PC850/PC1252 all share ASCII).

use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

/// Folds accented Latin characters to ASCII equivalents.
pub fn fold_accents(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' => {
                out.push('a')
            }
            'ç' | 'Ç' => out.push('c'),
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => out.push('e'),
            'ì' | 'í' | 'î' | 'ï' | 'Ì' | 'Í' | 'Î' | 'Ï' => out.push('i'),
            'ñ' | 'Ñ' => out.push('n'),
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' => out.push('o'),
            'ù' | 'ú' | 'û' | 'ü' | 'Ù' | 'Ú' | 'Û' | 'Ü' => out.push('u'),
            'ý' | 'ÿ' | 'Ý' => out.push('y'),
            'œ' | 'Œ' => out.push_str("oe"),
            'æ' | 'Æ' => out.push_str("ae"),
            '€' => out.push_str("EUR"),
            '’' | '‘' | '‚' => out.push('\''),
            '“' | '”' | '«' | '»' | '"' => out.push('"'),
            '–' | '—' | '―' => out.push('-'),
            '•' | '·' => out.push('*'),
            '×' => out.push('x'),
            '\u{202f}' | '\u{a0}' => out.push(' '),
            _ => {
                if ch.is_ascii() {
                    out.push(ch);
                } else {
                    out.push('?');
                }
            }
        }
    }
    out
}

/// Hard-wraps a line to `width` characters, breaking long words.
pub fn wrap_line(line: &str, width: usize) -> Vec<String> {
    if width == 0 {
        return vec![line.to_string()];
    }
    let mut out: Vec<String> = Vec::new();
    let mut remaining = line.to_string();
    while remaining.chars().count() > width {
        let cut_byte = remaining
            .char_indices()
            .nth(width)
            .map(|(i, _)| i)
            .unwrap_or(remaining.len());
        out.push(remaining[..cut_byte].to_string());
        remaining = remaining[cut_byte..].trim_start().to_string();
    }
    out.push(remaining);
    out
}

/// Builds an ESC/POS byte stream: initialize, left-aligned wrapped
/// text, feed lines, partial cut.
pub fn build_escpos(text: &str, width: usize) -> Vec<u8> {
    let mut bytes: Vec<u8> = Vec::new();
    bytes.extend_from_slice(&[0x1B, 0x40]); // ESC @ initialize
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]); // ESC a 0 left align
    let folded = fold_accents(text);
    for raw_line in folded.lines() {
        for wrapped in wrap_line(raw_line, width) {
            bytes.extend_from_slice(wrapped.as_bytes());
            bytes.extend_from_slice(b"\r\n");
        }
    }
    bytes.extend_from_slice(b"\r\n\r\n");
    bytes.extend_from_slice(&[0x1D, 0x56, 0x42, 0x00]); // GS V feed + partial cut
    bytes
}

/// Sends ESC/POS bytes to a network printer (TCP, default port 9100).
pub async fn print_tcp(host: &str, port: u16, payload: &[u8]) -> Result<(), String> {
    let addr = format!("{host}:{port}");
    let mut stream = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("Délai dépassé pour joindre l’imprimante {addr}."))?
        .map_err(|err| format!("Imprimante {addr} injoignable : {err}"))?;
    stream
        .write_all(payload)
        .await
        .map_err(|err| format!("Écriture vers l’imprimante impossible : {err}"))?;
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_accents_to_ascii() {
        assert_eq!(fold_accents("Café — à 12,50 €"), "Cafe - a 12,50 EUR");
        assert_eq!(fold_accents("Hôtel"), "Hotel");
    }

    #[test]
    fn escpos_has_init_wrap_and_cut() {
        let bytes = build_escpos("Bonjour le monde des recus thermiques", 10);
        assert_eq!(&bytes[0..2], &[0x1B, 0x40]);
        assert_eq!(&bytes[bytes.len() - 4..], &[0x1D, 0x56, 0x42, 0x00]);
        let text = String::from_utf8_lossy(&bytes);
        for line in text.lines() {
            // First line also contains the ESC @ / ESC a prefixes (@ and a are printable).
            let visible = line.chars().filter(|c| !c.is_control()).count();
            assert!(visible <= 12, "ligne trop longue: {line:?}");
        }
    }

    #[test]
    fn wrap_breaks_long_words() {
        let wrapped = wrap_line("abcdefghijklmnop", 5);
        assert_eq!(wrapped, vec!["abcde", "fghij", "klmno", "p"]);
    }
}
