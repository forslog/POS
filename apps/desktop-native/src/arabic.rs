//! Arabic shaping for egui display.
//!
//! egui's fontdue renderer performs no OpenType shaping, so Arabic
//! labels are transformed here into *visual* order using Unicode
//! Arabic Presentation Forms-B: contextual letter forms
//! (isolated/final/initial/medial), lam-alef ligatures, combining
//! marks kept with their base letter, and RTL run reversal (digit
//! and Latin runs keep their internal order).

#[derive(Clone, Copy, PartialEq)]
enum JoinClass {
    /// Connects to the previous letter only (ا، د، ر، و …).
    Right,
    /// Connects to previous and next letters.
    Dual,
    /// Never connects (همزة).
    None,
}

struct LetterInfo {
    forms: [Option<char>; 4], // isolated, final, initial, medial
    join: JoinClass,
}

fn info(ch: char) -> Option<LetterInfo> {
    let f = |iso: u32, fin: Option<u32>, ini: Option<u32>, med: Option<u32>| LetterInfo {
        forms: [
            char::from_u32(iso),
            fin.and_then(char::from_u32),
            ini.and_then(char::from_u32),
            med.and_then(char::from_u32),
        ],
        join: if ini.is_some() {
            JoinClass::Dual
        } else if fin.is_some() {
            JoinClass::Right
        } else {
            JoinClass::None
        },
    };
    let letter = match ch {
        'ء' => f(0xFE80, None, None, None),
        'آ' => f(0xFE81, Some(0xFE82), None, None),
        'أ' => f(0xFE83, Some(0xFE84), None, None),
        'ؤ' => f(0xFE85, Some(0xFE86), None, None),
        'إ' => f(0xFE87, Some(0xFE88), None, None),
        'ئ' => f(0xFE89, Some(0xFE8A), Some(0xFE8B), Some(0xFE8C)),
        'ا' => f(0xFE8D, Some(0xFE8E), None, None),
        'ب' => f(0xFE8F, Some(0xFE90), Some(0xFE91), Some(0xFE92)),
        'ة' => f(0xFE93, Some(0xFE94), None, None),
        'ت' => f(0xFE95, Some(0xFE96), Some(0xFE97), Some(0xFE98)),
        'ث' => f(0xFE99, Some(0xFE9A), Some(0xFE9B), Some(0xFE9C)),
        'ج' => f(0xFE9D, Some(0xFE9E), Some(0xFE9F), Some(0xFEA0)),
        'ح' => f(0xFEA1, Some(0xFEA2), Some(0xFEA3), Some(0xFEA4)),
        'خ' => f(0xFEA5, Some(0xFEA6), Some(0xFEA7), Some(0xFEA8)),
        'د' => f(0xFEA9, Some(0xFEAA), None, None),
        'ذ' => f(0xFEAB, Some(0xFEAC), None, None),
        'ر' => f(0xFEAD, Some(0xFEAE), None, None),
        'ز' => f(0xFEAF, Some(0xFEB0), None, None),
        'س' => f(0xFEB1, Some(0xFEB2), Some(0xFEB3), Some(0xFEB4)),
        'ش' => f(0xFEB5, Some(0xFEB6), Some(0xFEB7), Some(0xFEB8)),
        'ص' => f(0xFEB9, Some(0xFEBA), Some(0xFEBB), Some(0xFEBC)),
        'ض' => f(0xFEBD, Some(0xFEBE), Some(0xFEBF), Some(0xFEC0)),
        'ط' => f(0xFEC1, Some(0xFEC2), Some(0xFEC3), Some(0xFEC4)),
        'ظ' => f(0xFEC5, Some(0xFEC6), Some(0xFEC7), Some(0xFEC8)),
        'ع' => f(0xFEC9, Some(0xFECA), Some(0xFECB), Some(0xFECC)),
        'غ' => f(0xFECD, Some(0xFECE), Some(0xFECF), Some(0xFED0)),
        'ف' => f(0xFED1, Some(0xFED2), Some(0xFED3), Some(0xFED4)),
        'ق' => f(0xFED5, Some(0xFED6), Some(0xFED7), Some(0xFED8)),
        'ك' => f(0xFED9, Some(0xFEDA), Some(0xFEDB), Some(0xFEDC)),
        'ل' => f(0xFEDD, Some(0xFEDE), Some(0xFEDF), Some(0xFEE0)),
        'م' => f(0xFEE1, Some(0xFEE2), Some(0xFEE3), Some(0xFEE4)),
        'ن' => f(0xFEE5, Some(0xFEE6), Some(0xFEE7), Some(0xFEE8)),
        'ه' => f(0xFEE9, Some(0xFEEA), Some(0xFEEB), Some(0xFEEC)),
        'و' => f(0xFEED, Some(0xFEEE), None, None),
        'ي' => f(0xFEF1, Some(0xFEF2), Some(0xFEF3), Some(0xFEF4)),
        // Extended letters (Urdu/Persian/Azeri alphabet), Forms-A block.
        '\u{067E}' => f(0xFB56, Some(0xFB57), Some(0xFB58), Some(0xFB59)), // پ
        '\u{0679}' => f(0xFB66, Some(0xFB67), Some(0xFB68), Some(0xFB69)), // ٹ
        '\u{0686}' => f(0xFB7A, Some(0xFB7B), Some(0xFB7C), Some(0xFB7D)), // چ
        '\u{0688}' => f(0xFB88, Some(0xFB89), None, None),                 // ڈ (right-joining)
        '\u{0691}' => f(0xFB8C, Some(0xFB8D), None, None),                 // ڑ (right-joining)
        '\u{0698}' => f(0xFB8A, Some(0xFB8B), None, None),                 // ژ (right-joining)
        '\u{06A4}' => f(0xFB6A, Some(0xFB6B), Some(0xFB6C), Some(0xFB6D)), // ڤ
        '\u{06A9}' => f(0xFB8E, Some(0xFB8F), Some(0xFB90), Some(0xFB91)), // ک
        '\u{06AD}' => f(0xFBD3, Some(0xFBD4), Some(0xFBD5), Some(0xFBD6)), // ڭ
        '\u{06AF}' => f(0xFB92, Some(0xFB93), Some(0xFB94), Some(0xFB95)), // گ
        '\u{06BA}' => f(0xFB9E, Some(0xFB9F), Some(0xFB9E), Some(0xFB9F)), // ں
        '\u{06C1}' => f(0xFBA6, Some(0xFBA7), Some(0xFBA8), Some(0xFBA9)), // ھ
        '\u{06CC}' => f(0xFBFC, Some(0xFBFD), Some(0xFBFE), Some(0xFBFF)), // ی
        '\u{06D2}' => f(0xFBAE, Some(0xFBAF), None, None),                 // ے (right-joining)
        _ => return None,
    };
    Some(letter)
}

fn lam_alef(alef: char) -> Option<(char, char)> {
    // (isolated ligature, final ligature)
    match alef {
        'آ' => Some(('\u{FEF5}', '\u{FEF6}')),
        'أ' => Some(('\u{FEF7}', '\u{FEF8}')),
        'إ' => Some(('\u{FEF9}', '\u{FEFA}')),
        'ا' => Some(('\u{FEFB}', '\u{FEFC}')),
        _ => None,
    }
}

fn is_arabic_letter(ch: char) -> bool {
    // Letters (not digits 0660-0669/06F0-06F9), incl. tatweel.
    ('\u{0621}'..='\u{064a}').contains(&ch)
        || ('\u{066e}'..='\u{06d3}').contains(&ch)
        || ch == '\u{0640}'
}

fn is_arabic_mark(ch: char) -> bool {
    ('\u{064b}'..='\u{065f}').contains(&ch) || ch == '\u{0670}'
}

#[derive(Clone)]
struct Cluster {
    base: char,
    marks: String,
}

fn shape_word(clusters: &[Cluster]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < clusters.len() {
        let cluster = &clusters[i];
        let joins_prev = i > 0
            && matches!(
                info(clusters[i - 1].base).map(|inf| inf.join),
                Some(JoinClass::Dual)
            )
            || (i > 0 && clusters[i - 1].base == '\u{0640}');

        // Lam-alef ligature.
        if cluster.base == 'ل' {
            if let Some(next) = clusters.get(i + 1) {
                if let Some((iso, fin)) = lam_alef(next.base) {
                    let glyph = if joins_prev { fin } else { iso };
                    out.push(format!("{glyph}{}{}", cluster.marks, next.marks));
                    i += 2;
                    continue;
                }
            }
        }

        let Some(letter) = info(cluster.base) else {
            // Unknown letter or tatweel: keep as-is.
            out.push(format!("{}{}", cluster.base, cluster.marks));
            i += 1;
            continue;
        };
        let joins_next = i + 1 < clusters.len() && letter.join == JoinClass::Dual;
        let form = match (joins_prev, joins_next) {
            (false, false) => letter.forms[0],
            (true, false) => letter.forms[1],
            (false, true) => letter.forms[2],
            (true, true) => letter.forms[3],
        };
        let glyph = form.unwrap_or(cluster.base);
        out.push(format!("{glyph}{}", cluster.marks));
        i += 1;
    }
    out
}

#[derive(Clone)]
enum Atom {
    Arabic { base: char, marks: String },
    Space,
    Ltr(String),
}

/// Transforms logical-order Arabic text into the visual-order string
/// egui should draw (presentation forms, RTL run reversal).
pub fn shape_arabic(text: &str) -> String {
    if !text.chars().any(|c| ('\u{0600}'..='\u{06ff}').contains(&c)) {
        return text.to_string();
    }

    // Tokenize into atoms.
    let mut atoms: Vec<Atom> = Vec::new();
    let chars: Vec<char> = text.chars().collect();
    let mut idx = 0;
    while idx < chars.len() {
        let ch = chars[idx];
        if is_arabic_letter(ch) {
            let mut marks = String::new();
            idx += 1;
            while idx < chars.len() && is_arabic_mark(chars[idx]) {
                marks.push(chars[idx]);
                idx += 1;
            }
            atoms.push(Atom::Arabic { base: ch, marks });
        } else if ch == ' ' {
            atoms.push(Atom::Space);
            idx += 1;
        } else {
            let mut run = String::new();
            while idx < chars.len()
                && !is_arabic_letter(chars[idx])
                && !is_arabic_mark(chars[idx])
                && chars[idx] != ' '
            {
                run.push(chars[idx]);
                idx += 1;
            }
            atoms.push(Atom::Ltr(run));
        }
    }

    // Group into runs: an Arabic run is Arabic atoms plus spaces that
    // sit between two Arabic atoms. Everything else is an LTR run.
    #[derive(Clone)]
    enum Run {
        Rtl(Vec<Atom>),
        Ltr(Vec<Atom>),
    }
    let mut runs: Vec<Run> = Vec::new();
    let mut pos = 0;
    while pos < atoms.len() {
        match &atoms[pos] {
            Atom::Arabic { .. } => {
                let mut run_atoms: Vec<Atom> = Vec::new();
                while pos < atoms.len() {
                    match &atoms[pos] {
                        Atom::Arabic { .. } => {
                            run_atoms.push(atoms[pos].clone());
                            pos += 1;
                        }
                        Atom::Space => {
                            // Include the space only if Arabic follows.
                            let next_is_arabic =
                                matches!(atoms.get(pos + 1), Some(Atom::Arabic { .. }));
                            if next_is_arabic {
                                run_atoms.push(Atom::Space);
                                pos += 1;
                            } else {
                                break;
                            }
                        }
                        _ => break,
                    }
                }
                runs.push(Run::Rtl(run_atoms));
            }
            Atom::Space => {
                runs.push(Run::Ltr(vec![atoms[pos].clone()]));
                pos += 1;
            }
            Atom::Ltr(_) => {
                runs.push(Run::Ltr(vec![atoms[pos].clone()]));
                pos += 1;
            }
        }
    }

    // Shape each Arabic word (consecutive clusters), then reverse
    // clusters inside RTL runs, then reverse run order.
    let shape_run = |run_atoms: &[Atom]| -> Vec<String> {
        // Split into words / spaces, shape each word, reverse word clusters.
        let mut pieces: Vec<String> = Vec::new();
        let mut word: Vec<Cluster> = Vec::new();
        let flush = |word: &mut Vec<Cluster>, pieces: &mut Vec<String>| {
            if !word.is_empty() {
                let shaped = shape_word(word);
                for cluster_text in shaped.iter().rev() {
                    pieces.push(cluster_text.clone());
                }
                word.clear();
            }
        };
        for atom in run_atoms {
            match atom {
                Atom::Arabic { base, marks } => word.push(Cluster {
                    base: *base,
                    marks: marks.clone(),
                }),
                Atom::Space => {
                    flush(&mut word, &mut pieces);
                    pieces.push(" ".to_string());
                }
                Atom::Ltr(_) => {}
            }
        }
        flush(&mut word, &mut pieces);
        pieces
    };

    let mut visual_runs: Vec<String> = Vec::new();
    for run in runs.iter().rev() {
        match run {
            Run::Rtl(atoms_in_run) => visual_runs.push(shape_run(atoms_in_run).join("")),
            Run::Ltr(atoms_in_run) => {
                let mut s = String::new();
                for atom in atoms_in_run {
                    match atom {
                        Atom::Space => s.push(' '),
                        Atom::Ltr(t) => s.push_str(t),
                        Atom::Arabic { base, marks } => {
                            s.push(*base);
                            s.push_str(marks);
                        }
                    }
                }
                visual_runs.push(s);
            }
        }
    }
    visual_runs.join("")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codes(text: &str) -> Vec<u32> {
        text.chars().map(|c| c as u32).collect()
    }

    #[test]
    fn shapes_isolated_initial_medial_final() {
        // ب (isolated), باب: ب isolated, ا final, ب initial (visual order).
        assert_eq!(codes(&shape_arabic("ب")), vec![0xFE8F]);
        assert_eq!(codes(&shape_arabic("باب")), vec![0xFE8F, 0xFE8E, 0xFE91]);
        // طلب -> visual: final ب, medial ل, initial ط.
        assert_eq!(codes(&shape_arabic("طلب")), vec![0xFE90, 0xFEE0, 0xFEC3]);
    }

    #[test]
    fn shapes_words_and_lam_alef() {
        // السلام -> م isolated (after lam-alef ligature), ligature final, س medial, ل initial, ا isolated.
        assert_eq!(
            codes(&shape_arabic("السلام")),
            vec![0xFEE1, 0xFEFC, 0xFEB4, 0xFEDF, 0xFE8D]
        );
    }

    #[test]
    fn shapes_phrase_and_ltr_runs() {
        // المغرب -> ب iso, ر final, غ medial, م medial, ل initial, ا iso.
        assert_eq!(
            codes(&shape_arabic("المغرب")),
            vec![0xFE8F, 0xFEAE, 0xFED0, 0xFEE4, 0xFEDF, 0xFE8D]
        );
        // تقرير Z -> Latin run comes first visually.
        let shaped = shape_arabic("تقرير Z");
        assert!(shaped.starts_with("Z "), "got {shaped:?}");
    }

    #[test]
    fn non_arabic_unchanged() {
        assert_eq!(shape_arabic("POS — Caisse 123"), "POS — Caisse 123");
    }

    #[test]
    fn shapes_extended_letters() {
        // پول: ل isolated, و final, پ initial (Forms-A FB58).
        assert_eq!(
            codes(&shape_arabic("\u{067e}\u{0648}\u{0644}")),
            vec![0xFEDD, 0xFEEE, 0xFB58]
        );
        // گاو: و isolated, ا final, گ initial.
        assert_eq!(
            codes(&shape_arabic("\u{06af}\u{0627}\u{0648}")),
            vec![0xFEED, 0xFE8E, 0xFB94]
        );
        // چای: Farsi yeh isolated, ا final, چ initial.
        assert_eq!(
            codes(&shape_arabic("\u{0686}\u{0627}\u{06cc}")),
            vec![0xFBFC, 0xFE8E, 0xFB7C]
        );
    }
}
