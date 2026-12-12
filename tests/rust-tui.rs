#[path = "../dist/tokens.rs"]
#[allow(dead_code)]
mod tokens;

use tokens::{tui::{self, Mode}, BlockedKind, StatusSignal};

fn assert_no_forbidden_sgr(s: &str) {
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            let mut seq = String::new();
            for ch in chars.by_ref() {
                if ch == 'm' { break; }
                seq.push(ch);
            }
            for part in seq.split(';').filter(|p| !p.is_empty()) {
                let code: u16 = part.parse().expect("numeric SGR parameter");
                assert!(code != 38 && code != 48, "forbidden truecolor/256 SGR: {seq}");
                assert!(
                    !(40..=47).contains(&code) && !(100..=107).contains(&code),
                    "forbidden cell background SGR: {seq}"
                );
            }
        }
    }
}

#[test]
fn canonical_five_state_signal_order_and_stems() {
    let expected = [
        (StatusSignal::Error, "error", 31u8, '┆', '╍'),
        (StatusSignal::Blocked(None), "blocked", 33, '┃', '━'),
        (StatusSignal::Working, "working", 34, '╵', '─'),
        (StatusSignal::Done, "done", 32, '•', '·'),
        (StatusSignal::Idle, "idle", 90, '◦', '·'),
    ];
    for (i, (sig, name, fg, stem, bar)) in expected.into_iter().enumerate() {
        assert_eq!(StatusSignal::ALL[i], sig);
        assert_eq!(sig.as_str(), name);
        assert_eq!(sig.ansi_fg(), fg);
        assert_eq!(sig.tui_stem(), stem);
        assert_eq!(sig.tui_bar(), bar);
    }
    assert_eq!(StatusSignal::Blocked(Some(BlockedKind::Auth)).as_str(), "blocked");
    assert!(StatusSignal::Error < StatusSignal::Blocked(None));
    assert!(StatusSignal::Blocked(None) < StatusSignal::Working);
    assert!(StatusSignal::Working < StatusSignal::Done);
    assert!(StatusSignal::Done < StatusSignal::Idle);
}

#[test]
fn paint_respects_modes_and_strips_forbidden_sgr() {
    assert_eq!(Mode::resolve(None, false), Mode::Plain);
    assert_eq!(Mode::resolve(Some("1"), true), Mode::Mono);
    assert_eq!(Mode::resolve(Some(""), true), Mode::Ansi);
    assert_eq!(Mode::resolve(None, true), Mode::Ansi);

    assert_eq!(tui::paint("ok\x1b[31m\n", "1;7", Some(StatusSignal::Error), Mode::Plain), "ok [31m ");
    assert_eq!(tui::paint("tag", "1;7;38;2;255;0;0;48;5;200;41", Some(StatusSignal::Blocked(None)), Mode::Mono), "\x1b[1;7mtag\x1b[0m");

    let painted = tui::paint("tag", "1;7;38;2;255;0;0;48;5;200;41;104;9", Some(StatusSignal::Blocked(None)), Mode::Ansi);
    assert_eq!(painted, "\x1b[1;7;33mtag\x1b[0m");
    assert_no_forbidden_sgr(&painted);
}

#[test]
fn cells_clip_and_pad_handle_ansi_and_wide_glyphs() {
    let styled = tui::paint("ab", "1", Some(StatusSignal::Working), Mode::Ansi);
    assert_eq!(tui::cells(&styled), 2);
    assert_eq!(tui::cells(&tui::pad(&styled, 6)), 6);
    assert_eq!(tui::clip("abcdef", 4), "abc…");
    assert_eq!(tui::clip("日本語テスト", 5), "日本…");
    assert_eq!(tui::cells(&tui::clip("日本語テスト", 5)), 5);
}

#[test]
fn ledger_bar_exact_width_and_host_safe_escapes() {
    for width in [1, 5, 9, 24, 54, 118] {
        let bar = tui::ledger_bar([2, 3, 1, 4, 1], width, Mode::Ansi);
        assert_eq!(tui::cells(&bar), width, "width={width}");
        assert_no_forbidden_sgr(&bar);
    }
    assert_eq!(tui::ledger_bar([0, 0, 0, 0, 0], 10, Mode::Plain), "──────────");
    assert_eq!(tui::ledger_bar([1, 3, 0, 0, 0], 5, Mode::Plain), "╍ ━━━");
}
