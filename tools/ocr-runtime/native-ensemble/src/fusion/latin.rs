use super::{Reading, Row, best, decode, is_combining_mark, quality, scripts::Page};
use unicode_normalization::UnicodeNormalization;

fn skeleton(text: &str) -> impl Iterator<Item = char> + '_ {
    text.nfd().filter(|c| c.is_alphanumeric())
}

fn marks(text: &str) -> usize {
    text.nfd().filter(|c| is_combining_mark(*c)).count()
}

fn info(text: &str) -> usize {
    text.nfd()
        .filter(|c| is_combining_mark(*c) || "“”„‘’«»–—¿¡…".contains(*c))
        .count()
}

fn richer(primary: &str, latin: &str) -> bool {
    if primary == latin || !skeleton(primary).eq(skeleton(latin)) {
        return false;
    }
    info(latin) > info(primary)
        || (primary.replace(' ', "") == latin.replace(' ', "") && latin.len() > primary.len())
}

fn corroborates(original: &str, second: &str) -> bool {
    if original == second {
        return false;
    }
    if second
        .trim_start_matches(['«', '‹', '(', '“', '‘', '„'])
        .starts_with(['¡', '¿'])
        && second
            .trim_end_matches(['»', '›', ')', '”', '’'])
            .ends_with(['!', '?'])
    {
        return true;
    }
    if second.starts_with('“')
        && second.ends_with('”')
        && original.matches('“').count() != original.matches('”').count()
    {
        return true;
    }
    if second.strip_suffix('.') == Some(original) || original.replace(['\'', '‘'], "’") == second
    {
        return true;
    }
    if original.replace(' ', "") == second.replace(' ', "")
        && !original.contains("  ")
        && original.matches(' ').count() > second.matches(' ').count() + 1
    {
        return true;
    }
    if original.chars().count() == second.chars().count()
        && (marks(second) > marks(original) || (second.contains('ı') && original.contains('i')))
        && second
            .chars()
            .all(|c| c.is_ascii() || super::compact_script(c) == super::Script::Latin)
    {
        return true;
    }
    false
}

fn preserve_gaps(text: &str, alternative: &mut String) {
    if !text.contains("  ") || alternative.contains("  ") {
        return;
    }
    let mut pieces = alternative.split(' ');
    if text.split(' ').filter(|s| !s.is_empty()).count() != pieces.clone().count() {
        return;
    }
    let mut aligned = String::new();
    for (i, s) in text.split(' ').enumerate() {
        if i != 0 {
            aligned.push(' ');
        }
        if !s.is_empty()
            && let Some(piece) = pieces.next()
        {
            aligned.push_str(piece);
        }
    }
    *alternative = aligned;
}

/// Read a round final glyph as zero only in a well-formed clock time.
/// Two distinct readers must agree on the entire corrected line, including
/// the surrounding spaces and punctuation. Crop variants get no votes.
fn reconcile_time(text: &mut String, row: &Row) {
    if !text
        .as_bytes()
        .windows(3)
        .any(|p| matches!(p, [b':' | b'h' | b'H', b'0'..=b'5', b'o' | b'O']))
    {
        return;
    }
    static TIME: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"\b(?:[01]?[0-9]|2[0-3])[:hH][0-5][oO]\b").unwrap()
    });
    let mut times = TIME.find_iter(text).peekable();
    if times.peek().is_none() {
        return;
    }
    let mut corrected = text.clone();
    for time in times {
        corrected.replace_range(time.end() - 1..time.end(), "0");
    }
    let mut support = ["base", "latin", "small", "pg", "world", "rtl"]
        .into_iter()
        .filter_map(|name| row.get(name))
        .filter(|r| quality(r) >= 0.9 && r.text.trim() == corrected);
    if support.nth(1).is_some() {
        *text = corrected;
    }
}

pub(super) fn select(row: &Row, page: &Page) -> Reading {
    let mut out = best(row, &["small", "latin", "base", "pg"]);
    if let Some(r) = row.get("latin").filter(|r| {
        richer(&out.text, &r.text)
            || (quality(r) > 0.96
                && row
                    .get("base")
                    .is_some_and(|b| quality(b) > 0.96 && b.text == r.text)
                && skeleton(&out.text)
                    .map(|c| c.to_ascii_lowercase())
                    .eq(skeleton(&r.text).map(|c| c.to_ascii_lowercase()))
                && marks(&r.text) > marks(&out.text))
    }) {
        out = decode("latin", r);
    }
    if let Some(r) = row
        .get("base")
        .filter(|r| quality(r) > 0.935 && !r.text.is_empty())
    {
        let b = r.text.trim();
        if (out.text.chars().filter(|c| c.is_alphabetic()).count() * 10
            < b.chars().filter(|c| c.is_alphabetic()).count() * 7)
            || marks(b) >= 2 + marks(&out.text)
            || (b.contains('¡')
                && !out.text.contains('¡')
                && (b.replace('¡', "") == out.text || b.replace('¡', "i") == out.text))
            || (quality(r) > 0.94
                && marks(b) > marks(&out.text)
                && skeleton(b).eq(skeleton(&out.text))
                && b.matches(' ').count() == out.text.matches(' ').count())
        {
            out = decode("base", r);
        }
    }
    if let Some(pg) = row
        .get("pg")
        .filter(|r| !r.text.trim().is_empty() && r.text != out.text)
    {
        let mut other = decode("pg", pg);
        preserve_gaps(&out.text, &mut other.text);
        let same = row
            .get("latin")
            .is_some_and(|r| r.text == other.text && quality(r) > 0.96)
            && row
                .get("small")
                .is_some_and(|r| r.text == other.text && quality(r) > 0.96);
        let agreed = row.get("base").is_some_and(|b| {
            quality(b) > 0.94
                && row
                    .get("latin")
                    .is_some_and(|l| quality(l) > 0.94 && b.text == l.text)
                && skeleton(&b.text).eq(skeleton(&other.text))
                && marks(&b.text) > marks(&other.text)
                && out.confidence < 0.92
        });
        if agreed && !page.extended {
            return best(row, &["base"]);
        }
        if page.extended
            || corroborates(&out.text, &other.text)
            || (same && quality(pg) > 0.975)
            || (quality(pg) > 0.965 && out.confidence < 0.7)
        {
            out = other;
        }
    }
    reconcile_time(&mut out.text, row);
    out
}

#[test]
fn clock_zero_needs_two_independent_readings_and_token_boundaries() {
    let read = |s: &str| Reading {
        text: s.into(),
        confidence: 0.98,
    };
    for (raw, correct) in [("À 7h1o.", "À 7h10."), ("22:5O!", "22:50!")] {
        let mut row = Row::from([
            ("small".into(), read(raw)),
            ("pg".into(), read(raw)),
            ("base".into(), read(correct)),
            ("pg-pad".into(), read(correct)),
        ]);
        let mut selected = raw.to_string();
        reconcile_time(&mut selected, &row);
        assert_eq!(selected, raw);
        row.insert("latin".into(), read(correct));
        let page = Page::infer(std::slice::from_ref(&row));
        assert_eq!(select(&row, &page).text, correct);
    }
    for raw in ["A3h2o", "9H4on", "26:3O", "8h6o", "3:3o_1", "3:4oé"] {
        let changed = read(&raw.replace(['o', 'O'], "0"));
        let row = Row::from([("base".into(), changed.clone()), ("latin".into(), changed)]);
        let mut selected = raw.to_string();
        reconcile_time(&mut selected, &row);
        assert_eq!(selected, raw);
    }
}

/// A tightly spaced accent can land in the quote detector's field. Revisit
/// apostrophe shape only if the independent wide-alphabet reader agrees
/// with every non-quote character. Never replace a quotation or change
/// the number of characters, spaces or words here.
pub fn corroborate(rows: &[Row], items: &mut [Reading]) {
    fn canonical(c: char) -> char {
        if matches!(c, '’' | '‘') { '\'' } else { c }
    }
    for (row, item) in rows.iter().zip(items) {
        if !item.text.contains(['\'', '’', '‘'])
            || !item
                .text
                .chars()
                .any(|c| super::compact_script(c) == super::Script::Latin)
        {
            continue;
        }
        let Some(pg) = row.get("pg").filter(|p| quality(p) > 0.94) else {
            continue;
        };
        let candidate = pg.text.trim();
        // PG may expand an ellipsis to three dots. Align its apostrophes
        // to the observed line in either direction, without ever copying
        // the reader's dots into the result. Skip mixed or longer runs.
        let aligned;
        let candidate = if candidate.contains("....") || item.text.contains("....") {
            candidate
        } else if item.text.contains('…') && !item.text.contains("...") && candidate.contains("...")
        {
            aligned = candidate.replace("...", "…");
            &aligned
        } else if item.text.contains("...") && !item.text.contains('…') && candidate.contains('…')
        {
            aligned = candidate.replace('…', "...");
            &aligned
        } else {
            candidate
        };
        if item.text == candidate
            || !item
                .text
                .chars()
                .map(canonical)
                .eq(candidate.chars().map(canonical))
        {
            continue;
        }
        let mut previous = false;
        let mut chars = item.text.chars().peekable();
        let mut out = String::with_capacity(item.text.len());
        for other in candidate.chars() {
            let Some(c) = chars.next() else { break };
            let internal = previous && chars.peek().is_some_and(|c| c.is_alphabetic());
            out.push(if internal && canonical(c) == '\'' && other != '‘' {
                other
            } else {
                c
            });
            previous = c.is_alphanumeric();
        }
        item.text = out;
    }
}

#[test]
fn aligning_apostrophes_preserves_observed_ellipses_and_word_boundaries() {
    let read = |s: &str| Reading {
        text: s.into(),
        confidence: 0.99,
    };
    for (observed, pg, expected) in [
        ("A… it's late", "A... it’s late", "A… it’s late"),
        ("A... it's late", "A… it’s late", "A... it’s late"),
        ("She's here…", "She’s here...", "She’s here…"),
        ("She's here...", "She’s here…", "She’s here..."),
        ("A.... it's late", "A…. it’s late", "A.... it's late"),
        ("A… it's late", "A... it’s later", "A… it's late"),
        ("A… it's late", "A...  it’s late", "A… it's late"),
        ("A… 'test'", "A... ‘test’", "A… 'test'"),
    ] {
        let mut selected = [read(observed)];
        corroborate(&[Row::from([("pg".into(), read(pg))])], &mut selected);
        assert_eq!(selected[0].text, expected);
    }
}
