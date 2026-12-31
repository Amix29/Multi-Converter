use super::{Reading, Row, Script, best, compact_script, decode, quality};
use Script::*;
use unicode_normalization::UnicodeNormalization;

// Each reader votes only for alphabets in its vocabulary. Scores of
// correlated readers must not accumulate merely because they share a script.
fn supports(key: &str, s: Script) -> bool {
    match key {
        "base" => matches!(s, Greek | Latin | Cyrillic),
        "small" => matches!(s, Latin | Han),
        "rtl" => matches!(s, Hebrew | Arabic),
        "world" => matches!(
            s,
            Bengali | Gujarati | Telugu | Gurmukhi | Tamil | Devanagari | Thai | Ethiopic
        ),
        "latin" => s == Latin,
        "arabic" => s == Arabic,
        "korean" => s == Hangul,
        "th" => s == Thai,
        "devanagari" => s == Devanagari,
        _ => false,
    }
}

// One byte per Unicode Script value. Do not assign decomposed accents to a
// separate script. Japanese kana and ideographs count as one writing system.
fn dominant(text: &str) -> (Script, usize, usize) {
    let mut counts = [0usize; 256];
    let (mut family, mut count, mut total) = (Common, 0, 0);
    for c in text.chars().filter(|c| c.is_alphabetic()) {
        let kind = compact_script(c);
        if matches!(kind, Common | Inherited | Unknown) {
            continue;
        }
        total += 1;
        counts[kind as usize] += 1;
        if counts[kind as usize] > count {
            family = kind;
            count = counts[kind as usize];
        }
    }
    (family, count, total)
}

fn add(scores: &mut Vec<(Script, f32)>, key: Script, value: f32, sum: bool) {
    if let Some((_, v)) = scores.iter_mut().find(|(k, _)| *k == key) {
        *v = if sum { *v + value } else { v.max(value) };
    } else {
        scores.push((key, value))
    }
}

fn votes(row: &Row, out: &mut Vec<(Script, f32)>) {
    out.clear();
    for key in [
        "base",
        "rtl",
        "world",
        "latin",
        "small",
        "arabic",
        "devanagari",
        "korean",
        "th",
    ] {
        let Some(r) = row.get(key) else { continue };
        let (kind, n, total) = dominant(&r.text);
        if n < 2 || !supports(key, kind) {
            continue;
        }
        let prior = match key {
            "rtl" => 0.04 * row.get("route-rtl").map_or(0., quality),
            "world" => 0.04 * row.get("route-world").map_or(0., quality),
            "small" if kind == Han => 0.04,
            "latin" => 0.012,
            _ => 0.,
        };
        let score = (quality(r) + prior).powi(6) * n as f32 / (total.max(6) as f32);
        add(out, kind, score, false)
    }
    // A wide-vocabulary secondary reader can route sparse portfolios.
    if out.is_empty()
        && let Some(pg) = row.get("pg")
    {
        let (s, n, total) = dominant(&pg.text);
        if n > 0 {
            add(
                out,
                s,
                quality(pg).powi(6) * n as f32 / total.max(6) as f32,
                false,
            )
        }
    }
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub(super) enum ArabicKind {
    #[default]
    Standard,
    Persian,
    Urdu,
}

pub(super) struct Page {
    pub script: Script,
    pub extended: bool,
    pub underdots: bool,
    pub latin_code: bool,
    pub arabic: ArabicKind,
}
impl Page {
    pub fn infer(rows: &[Row]) -> Self {
        let mut combined = Vec::new();
        let mut scratch = Vec::new();
        let mut result = Self {
            script: Latin,
            extended: false,
            underdots: false,
            latin_code: false,
            arabic: ArabicKind::Standard,
        };
        for r in rows {
            votes(r, &mut scratch);
            for &(s, v) in &scratch {
                add(&mut combined, s, v, true)
            }
            for key in ["pg", "base", "small"] {
                let Some(t) = r.get(key) else { continue };
                result.latin_code |=
                    t.text.as_bytes().windows(3).any(|p| {
                        p[0].is_ascii_uppercase() && p[1] == b'-' && p[2].is_ascii_digit()
                    });
            }
            if let Some(pg) = r.get("pg") {
                for c in pg.text.chars().filter(|c| !c.is_ascii()) {
                    result.underdots |= std::iter::once(c).nfd().any(|ch| ch == '\u{0323}');
                    if "ٹڈڑںھہۂے۔ۓ".contains(c) {
                        result.arabic = ArabicKind::Urdu;
                    } else if result.arabic == ArabicKind::Standard && "پژگچکۀی".contains(c)
                    {
                        result.arabic = ArabicKind::Persian;
                    }
                    if "ɓƁƊɗƙƘṢṣọỌẹẸơƠưƯăĂđĐ".contains(c)
                        || (compact_script(c) == Latin
                            && std::iter::once(c)
                                .nfd()
                                .filter(|v| super::is_combining_mark(*v))
                                .take(2)
                                .count()
                                == 2)
                    {
                        result.extended = true;
                    }
                }
            }
        }
        if let Some((s, _)) = combined.iter().max_by(|a, b| a.1.total_cmp(&b.1)) {
            result.script = *s;
        }
        result
    }

    pub fn local(&self, row: &Row) -> Script {
        // Never let a page-wide majority erase a minority language in a
        // bilingual document. Require independent agreement on short labels.
        if let Some(pg) = row.get("pg") {
            let (s, n, total) = dominant(&pg.text);
            // A short Indic word can look like just two Hangul syllables.
            // Keep the page script when two independent readers agree on
            // the entire word. Padding variants of pg are not extra votes.
            if s == self.script
                && supports("world", s)
                && n >= 2
                && n * 2 >= total
                && quality(pg) > 0.86
                && row.get("world").is_some_and(|r| {
                    quality(r) > 0.70 && r.text.trim().nfc().eq(pg.text.trim().nfc())
                })
            {
                return s;
            }
            if s != self.script
                && n >= 2
                && n * 2 >= total
                && quality(pg) > 0.86
                && row.iter().any(|(key, r)| {
                    supports(key, s)
                        && (quality(r) > 0.87
                            || (quality(pg) > 0.98 && n >= 4 && quality(r) > 0.70))
                        // A single stray letter beside a number is not an
                        // independent script match for a two-letter label.
                        && matches!(dominant(&r.text), (script, count, _) if script == s && count >= 2)
                })
            {
                return s;
            }
        }
        for (key, s) in [("small", Han), ("korean", Hangul)] {
            if let Some(r) = row.get(key).filter(|r| quality(r) > 0.945) {
                let (script, n, total) = dominant(&r.text);
                if s == script && n >= 2 && n * 2 >= total {
                    return s;
                }
            }
        }
        self.script
    }
}

pub(super) fn codes(row: &Row, page: &Page) -> Reading {
    let mut primary = best(row, &["pg", "base"]);
    if !primary.text.contains('-') {
        return primary;
    }
    let mut chars: Vec<_> = primary.text.chars().collect();
    let pairs = "ΑΒΕΖΗΙΚΜΝΟΡΤΥΧАВЕКМНОРСТУХ"
        .chars()
        .zip("ABEZHIKMNOPTYXABEKMHOPCTYX".chars());
    for i in 1..chars.len().saturating_sub(1) {
        if chars[i] != '-' || !chars[i + 1].is_ascii_digit() {
            continue;
        }
        let len = chars[..i]
            .iter()
            .rev()
            .take_while(|c| c.is_uppercase())
            .take(7)
            .count();
        if !(1..=6).contains(&len) {
            continue;
        }
        let part = &mut chars[i - len..i];
        if page.latin_code || part.iter().any(char::is_ascii_uppercase) {
            for c in part {
                if let Some((_, mapped)) = pairs.clone().find(|&(source, _)| source == *c) {
                    *c = mapped;
                }
            }
        }
    }
    primary.text = chars.into_iter().collect();
    primary
}

pub(super) fn regional(row: &Row, script: Script) -> Reading {
    let keys: &[&str] = match script {
        Gujarati => &["tess-guj", "world", "pg"],
        Gurmukhi => &["tess-pan", "world", "pg"],
        Ethiopic => &["pg-wide", "pg", "world"],
        Bengali => &["pg-pad", "pg", "world"],
        Thai => &["pg-pad", "pg", "th", "world"],
        Devanagari => &["pg", "devanagari", "world"],
        _ => &["pg", "world"],
    };
    let mut result = best(row, keys);
    if matches!(script, Gujarati | Gurmukhi) && result.text.contains(['(', ')', '[', ']']) {
        repair_embedded_codes(&mut result.text, row);
    }
    if matches!(script, Gujarati | Gurmukhi)
        && result.confidence < 0.60
        && let Some(world) = row.get("world")
        && quality(world) > 0.9
        && dominant(&world.text).0 == script
    {
        result = decode("world", world);
    }
    if script == Devanagari {
        if !result.text.chars().any(char::is_alphabetic)
            && let Some(narrow) = row.get("pg-tight")
            && let Some(amount) = narrow.text.strip_prefix('₹')
            && !amount.is_empty()
            && amount.chars().all(char::is_numeric)
        {
            return decode("pg-tight", narrow);
        }
        if result.text.contains('ऑ') {
            let expanded = result.text.replace('ऑ', "ऑँ");
            let plain = result.text.replace('ऑ', "आ");
            let alternatives = ["pg", "pg-pad", "pg-wide", "pg-tight"]
                .iter()
                .filter_map(|k| row.get(*k))
                .map(|r| &r.text);
            if alternatives.clone().filter(|s| **s == expanded).count() >= 2
                && alternatives.clone().any(|s| *s == plain)
            {
                result.text = result.text.replace('ऑ', "आँ")
            }
        }
        let core = |t: &str| {
            t.nfd()
                .filter(|c| !matches!(c, 'ँ' | 'ं' | '़'))
                .collect::<String>()
        };
        let original = core(&result.text);
        for k in ["pg-pad", "pg-wide"] {
            let Some(alt) = row.get(k) else { continue };
            if core(&alt.text) == original
                && ((alt.text.contains('ँ') && !result.text.contains('ँ'))
                    || (alt.text.nfd().any(|c| c == '़')
                        && !result.text.nfd().any(|c| c == '़')
                        && (quality(alt) > 0.95
                            || alt.text.nfd().filter(|c| *c != '़').eq(result.text.nfd()))))
            {
                result = decode(k, alt);
            }
        }
        if result.text.contains("ंँ") || result.text.contains("ँं") {
            result.text = result.text.replace("ंँ", "ँ").replace("ँं", "ँ");
        }
    }
    if matches!(script, Thai | Ethiopic | Bengali | Devanagari)
        && result.text.starts_with(['‘', '’', '\'', '"'])
        && result.text.ends_with('”')
        && row.values().any(|r| r.text.starts_with('“'))
    {
        result
            .text
            .replace_range(..result.text.chars().next().unwrap().len_utf8(), "“");
    }
    // Missing terminal punctuation on an otherwise balanced quotation.
    // Require two independently read closing marks on the same line.
    if matches!(script, Gurmukhi | Gujarati | Bengali | Devanagari)
        && result.text.ends_with('”')
        && let Some(prefix) = result.text.strip_suffix('”')
        && !prefix.ends_with(['!', '?', '.', '।', '…'])
    {
        for mark in ["!”", "?”"] {
            if row
                .iter()
                .filter(|(key, r)| !key.starts_with("pg-") && r.text.ends_with(mark))
                .take(2)
                .count()
                == 2
            {
                result
                    .text
                    .replace_range(result.text.len() - '”'.len_utf8().., mark);
                break;
            }
        }
    }
    result
}

/// A non-Latin reader sometimes confuses a J and a closing parenthesis.
/// Require multiple complete Latin code readings with the same digits.
fn repair_embedded_codes(text: &mut String, row: &Row) {
    let mut fixed = String::new();
    for token in text.split(' ') {
        if !fixed.is_empty() {
            fixed.push(' ')
        }
        let Some((head, number)) = token.split_once('-').filter(|(h, n)| {
            h.contains(['(', ')', '[', ']'])
                && !n.is_empty()
                && n.chars().all(|c| c.is_ascii_digit())
                && h.chars()
                    .all(|c| c.is_ascii_uppercase() || "()[]".contains(c))
        }) else {
            fixed.push_str(token);
            continue;
        };
        let candidate = |s: &str| {
            s.split_once('-').is_some_and(|(lead, digits)| {
                digits == number
                    && lead.len() == head.len()
                    && lead
                        .chars()
                        .zip(head.chars())
                        .all(|(a, b)| a.is_ascii_uppercase() && (a == b || "()[]".contains(b)))
            })
        };
        let mut counts = std::collections::BTreeMap::new();
        for r in row.values() {
            if let Some(other) = r.text.split_whitespace().find(|t| candidate(t)) {
                *counts.entry(other).or_insert(0) += 1;
            }
        }
        let best = counts
            .iter()
            .filter(|(_, count)| **count >= 2)
            .max_by_key(|(_, count)| **count);
        fixed.push_str(best.map_or(token, |(value, _)| *value))
    }
    *text = fixed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(key: &str, text: &str, confidence: f32) -> (String, Reading) {
        (
            key.into(),
            Reading {
                text: text.into(),
                confidence,
            },
        )
    }

    #[test]
    fn independent_bengali_readings_outweigh_an_isolated_hangul_guess() {
        let rows = [
            Row::from([
                sample("pg", "কলম", 0.97),
                sample("pg-pad", "কলম", 0.95),
                sample("world", "কলম", 0.83),
                sample("korean", "사과", 0.97),
            ]),
            Row::from([sample("world", "লেখার উপকরণ", 0.995)]),
            Row::from([
                sample("pg", "한국어", 0.98),
                sample("korean", "한국어", 0.99),
            ]),
        ];
        let page = Page::infer(&rows);
        assert_eq!(page.script, Bengali);
        assert_eq!(page.local(&rows[0]), Bengali);
        assert_eq!(page.local(&rows[2]), Hangul);
        let output = super::super::fuse(&[], &rows);
        assert_eq!(output[0].text, "কলম");
        assert_eq!(output[2].text, "한국어");
    }

    #[test]
    fn padding_alone_cannot_suppress_a_korean_label() {
        let page = Page::infer(&[Row::from([sample("world", "লেখার উপকরণ", 0.99)])]);
        let mut row = Row::from([
            sample("pg", "কলম", 0.97),
            sample("pg-pad", "কলম", 0.95),
            sample("korean", "사과", 0.99),
        ]);
        assert_eq!(page.local(&row), Hangul);
        row.extend([sample("world", "কলম", 0.30)]);
        assert_eq!(page.local(&row), Hangul);
        row.extend([sample("world", "খাতা", 0.99)]);
        assert_eq!(page.local(&row), Hangul);
    }
}
