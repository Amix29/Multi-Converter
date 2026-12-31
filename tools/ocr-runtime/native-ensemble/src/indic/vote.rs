//! A weighted glyph vote with separate slots for insertions. Matching formerly
//! used Python SequenceMatcher. Splitting at longest contiguous common runs
//! keeps the same earliest-run tie break, including repeated syllables.
use super::{Hypothesis, Reading};
use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

fn match_runs(a: &[char], b: &[char]) -> Vec<(usize, usize, usize)> {
    let mut matched = Vec::new();
    let mut stack = vec![(0, a.len(), 0, b.len())];
    let mut lengths = vec![0usize; b.len() + 1];
    while let Some((x0, x1, y0, y1)) = stack.pop() {
        let (mut x, mut y, mut n) = (0, 0, 0);
        lengths[y0..=y1].fill(0);
        for (i, c) in a.iter().enumerate().take(x1).skip(x0) {
            let mut last = 0;
            for j in y0..y1 {
                let v = if *c == b[j] { last + 1 } else { 0 };
                last = lengths[j + 1];
                lengths[j + 1] = v;
                if v > n {
                    (x, y, n) = (i + 1 - v, j + 1 - v, v);
                }
            }
        }
        if n > 0 {
            matched.push((x, y, n));
            if x > x0 && y > y0 {
                stack.push((x0, x, y0, y));
            }
            if x + n < x1 && y + n < y1 {
                stack.push((x + n, x1, y + n, y1));
            }
        }
    }
    matched.sort_unstable();
    matched
}

pub(super) fn align(a: &[char], b: &[char]) -> Vec<String> {
    let mut out = vec![String::new(); a.len() * 2 + 1];
    let (mut i, mut j) = (0, 0);
    for (x, y, n) in match_runs(a, b).into_iter().chain([(a.len(), b.len(), 0)]) {
        let shared = (x - i).min(y - j);
        for k in 0..shared {
            out[(i + k) * 2 + 1].push(b[j + k]);
        }
        out[x * 2].extend(&b[j + shared..y]);
        for k in 0..n {
            out[(x + k) * 2 + 1].push(b[y + k]);
        }
        (i, j) = (x + n, y + n);
    }
    out
}

fn add<'a>(table: &mut Vec<(&'a str, f64)>, value: &'a str, weight: f64) {
    if let Some((_, w)) = table.iter_mut().find(|(t, _)| *t == value) {
        *w += weight;
    } else {
        table.push((value, weight));
    }
}

fn best<'a>(table: &[(&'a str, f64)]) -> (&'a str, f64) {
    table
        .iter()
        .copied()
        .reduce(|a, b| if a.1 >= b.1 { a } else { b })
        .unwrap_or_default()
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_ascii_alphabetic())
        .filter(|s| !s.is_empty())
}

// A Latin code can be unreadable by the two Gurmukhi models. Keep that
// code verbatim, but do not throw away a consistent vowel sign elsewhere.
// Demand an identical neighbouring word as a positional anchor, and the
// same consonants, whitespace and punctuation in the candidate word.
fn recover_vowel(source: &str, primary: &[Hypothesis], extra: &[Hypothesis]) -> Option<String> {
    if primary.len() != 6 || extra.len() != 8 || source.contains("  ") {
        return None;
    }
    let tokens = source.split(' ').collect::<Vec<_>>();
    let candidates = primary
        .iter()
        .chain(extra)
        .map(|(text, score)| (text.split(' ').collect::<Vec<_>>(), *score))
        .collect::<Vec<_>>();
    let vowel = |c: char| {
        matches!(
            c,
            '\u{a3e}'..='\u{a42}' | '\u{a47}' | '\u{a48}' | '\u{a4b}' | '\u{a4c}'
        )
    };
    let mut correction = None;
    for (i, &token) in tokens.iter().enumerate() {
        if !token.chars().any(vowel) || token.chars().any(|c| c.is_ascii_alphanumeric()) {
            continue;
        }
        let mut proposed = None;
        let mut votes = [0; 4];
        let anchors = [i.wrapping_sub(1), i + 1].into_iter().filter(|&k| {
            tokens
                .get(k)
                .is_some_and(|s| s.chars().any(|c| matches!(c, '\u{a15}'..='\u{a39}')))
        });
        if anchors.clone().next().is_none() {
            continue;
        }
        for (j, (row, score)) in candidates.iter().enumerate() {
            if *score < 80
                || row.len() != tokens.len()
                || anchors.clone().any(|k| tokens[k] != row[k])
            {
                continue;
            }
            if row[i] == token {
                proposed = None;
                break;
            }
            if row[i].len() != token.len() {
                continue;
            }
            let mut delta = token.chars().zip(row[i].chars()).filter(|(a, b)| a != b);
            let Some((a, b)) = delta.next() else { continue };
            if !vowel(a) || !vowel(b) || delta.next().is_some() {
                continue;
            }
            if proposed.is_some_and(|s| s != row[i]) {
                proposed = None;
                break;
            }
            proposed = Some(row[i]);
            // Both readers must independently agree, on the ordinary
            // and the relit/binarized views. A single vote cannot win.
            votes[if j < 6 { j / 3 } else { 2 + (j - 6) / 4 }] += 1;
        }
        if let Some(s) = proposed
            && !votes.contains(&0)
            && votes.iter().sum::<usize>() >= 6
        {
            if correction.is_some() {
                return None;
            }
            correction = Some((i, s));
        }
    }
    let (i, value) = correction?;
    let mut output = tokens;
    output[i] = value;
    Some(output.join(" "))
}

fn consensus(source: &str, main: &[Hypothesis], gujarati: bool) -> String {
    let mut options = Vec::new();
    for (text, score) in main {
        if !text.is_empty() {
            add(
                &mut options,
                text,
                (f64::from(*score) * 0.01).powi(3).max(0.05),
            );
        }
    }
    add(&mut options, source, main.len() as f64 * 0.2);
    let pivot = best(&options).0.chars().collect::<Vec<_>>();
    let candidates = options
        .iter()
        .map(|(text, w)| (align(&pivot, &text.chars().collect::<Vec<_>>()), *w))
        .collect::<Vec<_>>();
    let mut voted = String::new();
    for pos in 0..=pivot.len() * 2 {
        let mut table = Vec::new();
        for (slots, weight) in &candidates {
            add(&mut table, &slots[pos], *weight);
        }
        voted.push_str(best(&table).0);
    }
    if voted.is_empty()
        || (!gujarati
            && (!source.chars().any(char::is_alphabetic)
                || (words(source).next().is_some() && words(source).ne(words(&voted)))))
    {
        return source.into();
    }
    voted
}

static OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Pi}").unwrap());
static CLOSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Pf}").unwrap());
static PUNCT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{Pi}\p{Pf}\p{Po}]").unwrap());
static CURRENCY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\p{Sc}").unwrap());
static BRACKET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Ps}").unwrap());
static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Pe}").unwrap());
static NUMBERS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d+").unwrap());

fn paired(s: &str) -> bool {
    OPEN.find_iter(s).count() == CLOSE.find_iter(s).count()
}
fn balanced(s: &str) -> bool {
    BRACKET.find_iter(s).count() == END.find_iter(s).count()
}

fn restore_tokens(s: &str, all: &[Hypothesis]) -> String {
    let mut text = s;
    let base = PUNCT.replace_all(s, "");
    let mut candidates = Vec::new();
    for (t, _) in all {
        if PUNCT.replace_all(t, "") == base {
            add(&mut candidates, t, 1.);
        }
    }
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    for (candidate, n) in candidates {
        if candidate.chars().count() <= text.chars().count() || !paired(candidate) {
            continue;
        }
        let mut chars = candidate.chars();
        if (n >= 2. && text.chars().all(|c| chars.any(|d| d == c)))
            || (!paired(text) && candidate.ends_with(text))
        {
            text = candidate;
        }
    }
    let mut tokens = text.split_whitespace().collect::<Vec<_>>();
    if tokens.join(" ") != text {
        return text.to_owned();
    }
    let len = tokens.len();
    for (i, word) in tokens.iter_mut().enumerate() {
        if balanced(word) || !word.chars().any(char::is_numeric) || words(word).next().is_none() {
            continue;
        }
        let mut table = Vec::new();
        for (t, _) in all {
            let mut seq = t.split_whitespace();
            if seq.clone().count() != len {
                continue;
            }
            if let Some(token) = seq.nth(i)
                && token.is_ascii()
                && balanced(token)
                && words(token).next().is_some()
                && word
                    .chars()
                    .filter(|x| x.is_numeric())
                    .eq(token.chars().filter(|x| x.is_numeric()))
            {
                add(&mut table, token, 1.);
            }
        }
        if !table.is_empty() {
            *word = best(&table).0;
        }
    }
    tokens.join(" ")
}

fn money(s: String, all: &[Hypothesis]) -> String {
    if s.contains(' ') || !s.chars().any(char::is_numeric) {
        return s;
    }
    let mut units = Vec::new();
    for (t, _) in all {
        if let Some(m) = CURRENCY.find(t) {
            add(&mut units, m.as_str(), 1.);
        }
    }
    let (unit, n) = best(&units);
    if n < 2. {
        return s;
    }
    let decimal = |v: &str| !v.is_empty() && v.chars().all(char::is_numeric);
    if decimal(&s) && all.iter().any(|(t, _)| t.strip_prefix(unit) == Some(&s)) {
        return format!("{unit}{s}");
    }
    if let Some(head) = s.chars().next()
        && !head.is_numeric()
        && decimal(&s[head.len_utf8()..])
        && all
            .iter()
            .filter(|(t, w)| {
                t.starts_with(unit)
                    && *w >= 60
                    && t.chars().count() == s.chars().count()
                    && t.chars().next_back() == s.chars().next_back()
            })
            .count()
            >= 2
    {
        return format!("{unit}{}", &s[head.len_utf8()..]);
    }
    let mut table = Vec::new();
    for (t, _) in all {
        if t.strip_prefix(unit).is_some_and(decimal) {
            add(&mut table, t, 1.);
        }
    }
    let (t, count) = best(&table);
    if count >= 2. { t.to_owned() } else { s }
}

fn relight(previous: String, aux: &[Hypothesis]) -> String {
    let mut options = Vec::new();
    for (i, (s, score)) in aux.iter().enumerate() {
        if i % 4 != 3 && *score >= 80 && !s.is_empty() {
            add(&mut options, s, 1.);
        }
    }
    let (proposal, n) = best(&options);
    if n < 2.
        || options.iter().any(|&(s, m)| s == previous && m >= n)
        || !paired(proposal)
        || proposal.starts_with(['_', '\u{60}'])
        || !proposal.chars().any(char::is_alphabetic)
        || NUMBERS
            .find_iter(proposal)
            .map(|m| m.as_str())
            .ne(NUMBERS.find_iter(&previous).map(|m| m.as_str()))
    {
        return previous;
    }
    let a = previous.chars().collect::<Vec<_>>();
    let b = proposal.chars().collect::<Vec<_>>();
    let matched = match_runs(&a, &b).iter().map(|x| x.2).sum::<usize>();
    if matched * 200 >= 65 * (a.len() + b.len()) {
        proposal.into()
    } else {
        previous
    }
}

pub(super) fn choose(
    source: &str,
    main: &[Hypothesis],
    aux: &[Hypothesis],
    supplement: &[Hypothesis],
    gujarati: bool,
    uneven: bool,
) -> Option<Reading> {
    // Bound every alignment, including adversarial very long strings.
    if source.chars().count() > 512
        || main
            .iter()
            .chain(aux)
            .chain(supplement)
            .any(|(s, _)| s.chars().count() > 512)
    {
        return None;
    }
    let clean = |items: &[Hypothesis]| {
        items
            .iter()
            .map(|(s, w)| (s.trim().nfc().collect::<String>(), *w))
            .collect::<Vec<_>>()
    };
    let primary = clean(main);
    let extra = clean(aux);
    let source = source.nfc().collect::<String>();
    let mut chosen = consensus(&source, &primary, gujarati);
    let empty = primary.iter().all(|(s, _)| s.is_empty());
    let mut all = primary
        .iter()
        .chain(&extra)
        .filter(|(s, _)| !s.is_empty())
        .cloned()
        .collect::<Vec<_>>();
    if all.is_empty() {
        return None;
    }
    if !primary.iter().any(|(s, _)| s == &chosen && !s.is_empty()) {
        let mut table = Vec::new();
        for (text, w) in &extra {
            if !text.is_empty() && (empty || *w >= 85) {
                add(&mut table, text, 1.);
            }
        }
        if empty {
            table.sort_by_key(|&(s, _)| {
                std::cmp::Reverse((
                    extra
                        .iter()
                        .filter(|(v, _)| v == s)
                        .map(|(_, w)| u32::from(*w))
                        .sum::<u32>(),
                    s.chars().count(),
                ))
            });
        }
        let (t, n) = best(&table);
        if empty
            || (n as usize > extra.iter().filter(|(s, _)| !s.is_empty()).count() / 2
                && !t.chars().chain(chosen.chars()).any(char::is_numeric))
        {
            chosen = t.to_owned();
        }
    }
    chosen = restore_tokens(&chosen, &all);
    all.extend(clean(supplement));
    chosen = money(chosen, &all);
    if uneven {
        chosen = relight(chosen, &extra);
    }
    if !gujarati
        && chosen == source
        && words(&source).next().is_some()
        && let Some(s) = recover_vowel(&source, &primary, &extra)
    {
        chosen = s;
    }
    if chosen.is_empty() {
        return None;
    }
    let confidence = all
        .iter()
        .filter(|(s, _)| s == &chosen)
        .map(|(_, w)| f32::from(*w))
        .reduce(f32::max)
        .unwrap_or_else(|| all.iter().map(|(_, w)| f32::from(*w)).sum::<f32>() / all.len() as f32)
        / 100.;
    Some(Reading {
        text: chosen,
        confidence,
    })
}
