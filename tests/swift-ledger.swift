// Executable tests for TUIGrammar ledger, styling, selection and cell geometry.
// Zero dependencies. Run by concatenating with the generated tokens:
//
//   cat dist/tokens.swift tests/swift-ledger.swift > /tmp/swift-ledger.swift && swift /tmp/swift-ledger.swift
//   # or: swiftc -o /tmp/swift-ledger /tmp/swift-ledger.swift && /tmp/swift-ledger
//
// Exits non-zero (trap) on any failure.

final class SwiftLedgerChecks {
    private(set) var passed = 0
    private(set) var failures: [String] = []

    func expect(_ condition: Bool, _ message: @autoclosure () -> String, line: UInt = #line) {
        if condition { passed += 1 } else { failures.append("line \(line): \(message())") }
    }

    func expectEqual<T: Equatable>(_ actual: T, _ expected: T, _ message: String, line: UInt = #line) {
        expect(actual == expected, "\(message) — expected \(String(reflecting: expected)), got \(String(reflecting: actual))", line: line)
    }
}

let check = SwiftLedgerChecks()
let esc = "\u{1B}"

func ledgerSignals(_ segments: [TUIGrammar.LedgerSegment]) -> [StatusSignal] { segments.map { $0.signal } }
func ledgerWidths(_ segments: [TUIGrammar.LedgerSegment]) -> [Int] { segments.map { $0.width } }

// MARK: - Blocked subtypes aggregate into .blocked(nil)

do {
    let counts: [StatusSignal: Int] = [
        .blocked(.permission): 3,
        .blocked(.auth): 2,
        .blocked(.question): 1,
        .blocked(nil): 4,
        .error: 1,
    ]
    let buckets = TUIGrammar.ledgerBuckets(counts: counts)
    check.expectEqual(buckets.map { $0.signal }, [.error, .blocked(nil)], "buckets keep canonical order with one blocked bucket")
    check.expectEqual(buckets.map { $0.count }, [1, 10], "blocked subtypes sum into blocked bucket")

    let onlySubtypes: [StatusSignal: Int] = [.blocked(.auth): 5, .working: 5]
    let segs = TUIGrammar.ledgerSegments(counts: onlySubtypes, width: 21)
    check.expectEqual(ledgerSignals(segs), [.blocked(nil), .working], "blocked subtype without .blocked(nil) key is not lost")
    check.expectEqual(segs.first?.count, 5, "blocked subtype count preserved")
    check.expectEqual(ledgerWidths(segs), [10, 10], "even split around 1-cell gap")
}

// MARK: - Non-positive counts, empty input, saturation

do {
    let layout = TUIGrammar.ledgerLayout(counts: [.error: 0, .done: -4, .idle: 0], width: 20)
    check.expect(layout.segments.isEmpty, "all non-positive counts -> no segments")
    check.expectEqual(layout.fallback, .canonical, "empty ledger is canonical")
    check.expectEqual(TUIGrammar.ledgerSegments(counts: [:], width: 10).count, 0, "empty counts -> []")

    let huge = TUIGrammar.ledgerBuckets(counts: [.blocked(.auth): Int.max, .blocked(.question): Int.max])
    check.expectEqual(huge.first?.count, Int.max, "blocked aggregation saturates instead of overflowing")
    let hugeLayout = TUIGrammar.ledgerLayout(counts: [.blocked(.auth): Int.max, .blocked(nil): Int.max, .done: 1], width: 10)
    check.expectEqual(hugeLayout.totalWidth, 10, "saturated totals still fill width exactly")
}

// MARK: - Gap helper

check.expectEqual(TUIGrammar.ledgerGapWidth(activeBuckets: 0, width: 10), 0, "no buckets -> no gap")
check.expectEqual(TUIGrammar.ledgerGapWidth(activeBuckets: 1, width: 1), 0, "single bucket never gaps")
check.expectEqual(TUIGrammar.ledgerGapWidth(activeBuckets: 2, width: 3), 1, "2 buckets need 3 cells for a gap")
check.expectEqual(TUIGrammar.ledgerGapWidth(activeBuckets: 2, width: 2), 0, "2 buckets in 2 cells -> contiguous")
check.expectEqual(TUIGrammar.ledgerGapWidth(activeBuckets: 5, width: 9), 1, "5 buckets in 9 cells -> gaps")
check.expectEqual(TUIGrammar.ledgerGapWidth(activeBuckets: 5, width: 8), 0, "5 buckets in 8 cells -> no gaps")

// MARK: - Explicit fallbacks at narrow widths

let allFive: [StatusSignal: Int] = [.error: 1, .blocked(.permission): 2, .working: 3, .done: 10, .idle: 4]
let canonicalFive: [StatusSignal] = [.error, .blocked(nil), .working, .done, .idle]

do {
    let at9 = TUIGrammar.ledgerLayout(counts: allFive, width: 9)
    check.expectEqual(at9.fallback, .canonical, "width 2n-1 keeps gaps")
    check.expectEqual(at9.gapWidth, 1, "width 2n-1 gap = 1")
    check.expectEqual(ledgerWidths(at9.segments), [1, 1, 1, 1, 1], "width 2n-1 -> 1 cell each")
    check.expectEqual(at9.totalWidth, 9, "width 2n-1 fills exactly")

    let at7 = TUIGrammar.ledgerLayout(counts: allFive, width: 7)
    check.expectEqual(at7.fallback, .contiguous, "insufficient room for gaps -> contiguous")
    check.expectEqual(at7.gapWidth, 0, "contiguous gap = 0")
    check.expectEqual(ledgerSignals(at7.segments), canonicalFive, "contiguous keeps all buckets in canonical order")
    check.expectEqual(at7.totalWidth, 7, "contiguous fills exactly (old allocator overflowed to 9)")

    let at5 = TUIGrammar.ledgerLayout(counts: allFive, width: 5)
    check.expectEqual(at5.fallback, .contiguous, "width == n -> contiguous")
    check.expectEqual(ledgerWidths(at5.segments), [1, 1, 1, 1, 1], "width == n -> 1 cell each")

    let at3 = TUIGrammar.ledgerLayout(counts: allFive, width: 3)
    check.expectEqual(at3.fallback, .truncated, "width < n -> truncated")
    check.expectEqual(ledgerSignals(at3.segments), [.error, .blocked(nil), .working], "truncation keeps most severe buckets")
    check.expectEqual(at3.droppedSignals, [.done, .idle], "truncation reports dropped buckets")
    check.expectEqual(at3.totalWidth, 3, "truncated fills exactly")

    let at0 = TUIGrammar.ledgerLayout(counts: allFive, width: 0)
    check.expect(at0.segments.isEmpty, "width 0 -> no segments")
    check.expectEqual(at0.droppedSignals, canonicalFive, "width 0 reports every bucket dropped")
    check.expect(TUIGrammar.ledgerLayout(counts: allFive, width: -3).segments.isEmpty, "negative width -> no segments")
}

// MARK: - Invariant sweep: never overflow, exact fill, canonical order

do {
    let combos: [[StatusSignal: Int]] = [
        allFive,
        [.error: 1],
        [.idle: 1000, .error: 1],
        [.blocked(.auth): 1, .blocked(.question): 1, .done: 1],
        [.working: 7, .done: 7],
        [.error: 999_999, .blocked(nil): 1, .working: 1, .done: 1, .idle: 1],
        [.error: 1, .blocked(nil): 1, .working: 1, .done: 1, .idle: 999_999],
    ]
    var sweepFailures = 0
    for counts in combos {
        let n = TUIGrammar.ledgerBuckets(counts: counts).count
        for width in -2...140 {
            let layout = TUIGrammar.ledgerLayout(counts: counts, width: width)
            let cells = max(0, width)
            var ok = layout.totalWidth <= cells
            ok = ok && layout.segments.allSatisfy { $0.width >= 1 }
            if cells >= n { ok = ok && layout.totalWidth == cells && layout.segments.count == n }
            let ranks = layout.segments.map { $0.signal.severityRank }
            ok = ok && ranks == ranks.sorted() && Set(ranks).count == ranks.count
            ok = ok && layout.gapWidth == TUIGrammar.ledgerGapWidth(activeBuckets: layout.segments.count, width: cells)
            let rendered = TUIGrammar.ledgerBar(layout, style: .plain)
            ok = ok && TUIGrammar.cellWidth(rendered) == layout.totalWidth
            if !ok {
                sweepFailures += 1
                if sweepFailures <= 5 { check.expect(false, "sweep failed for \(counts) at width \(width): \(layout)") }
            }
        }
    }
    check.expectEqual(sweepFailures, 0, "ledger invariant sweep")
}

// MARK: - Proportional parity with specimens/terminal.html

check.expectEqual(ledgerWidths(TUIGrammar.ledgerSegments(counts: [.working: 1, .done: 3], width: 9)), [2, 6], "floor shares")
check.expectEqual(ledgerWidths(TUIGrammar.ledgerSegments(counts: [.error: 1, .done: 1, .idle: 1], width: 12)), [4, 3, 3], "remainder round-robins from error")
check.expectEqual(ledgerWidths(TUIGrammar.ledgerSegments(counts: [.error: 1, .idle: 1000], width: 12)), [1, 10], "min 1 cell, shrink from idle")

// MARK: - Ledger bar rendering

do {
    let at9 = TUIGrammar.ledgerLayout(counts: allFive, width: 9)
    check.expectEqual(TUIGrammar.ledgerBar(at9, style: .plain), "╍ ━ ─ · ·", "plain bar textures + gaps")
    check.expectEqual(TUIGrammar.ledgerBar(at9, style: .monochrome), "╍ ━ ─ · ·", "monochrome bar has no color")
    let colored = TUIGrammar.ledgerBar(at9, style: .ansi16)
    check.expect(colored.hasPrefix(esc + "[31m╍" + esc + "[0m " + esc + "[33m━"), "ansi16 bar wraps each run in its ANSI-16 fg")
    check.expect(!colored.contains("38;2;") && !colored.contains("48;2;") && !colored.contains("[4"), "ansi16 bar never emits RGB or backgrounds")
    let at7 = TUIGrammar.ledgerLayout(counts: allFive, width: 7)
    check.expect(!TUIGrammar.ledgerBar(at7, style: .plain).contains(" "), "contiguous bar has no gaps")
}

// MARK: - Style resolution

check.expectEqual(TUIGrammar.Style.resolve(noColor: nil, isTTY: true), .ansi16, "TTY default ansi16")
check.expectEqual(TUIGrammar.Style.resolve(noColor: "", isTTY: true), .ansi16, "empty NO_COLOR ignored")
check.expectEqual(TUIGrammar.Style.resolve(noColor: "1", isTTY: true), .monochrome, "NO_COLOR -> monochrome")
check.expectEqual(TUIGrammar.Style.resolve(noColor: nil, isTTY: false), .plain, "non-TTY -> plain")
check.expectEqual(TUIGrammar.Style.resolve(noColor: "1", isTTY: false), .plain, "non-TTY wins over NO_COLOR")
check.expectEqual(TUIGrammar.paint("", ansi16: "\u{1B}[31m", style: .ansi16), "", "empty text never emits dangling SGR")

// MARK: - Stems

check.expectEqual(TUIGrammar.stem(.error, style: .ansi16), esc + "[1m" + esc + "[31m┆" + esc + "[0m", "error stem bold red")
check.expectEqual(TUIGrammar.stem(.blocked(.auth), style: .ansi16), esc + "[1m" + esc + "[33m┃" + esc + "[0m", "blocked subtype stem bold amber")
check.expectEqual(TUIGrammar.stem(.working, style: .ansi16), esc + "[34m╵" + esc + "[0m", "working stem blue, not bold")
check.expectEqual(TUIGrammar.stem(.done, style: .ansi16), esc + "[32m•" + esc + "[0m", "done stem green")
check.expectEqual(TUIGrammar.stem(.idle, style: .ansi16), esc + "[90m◦" + esc + "[0m", "idle stem muted")
check.expectEqual(TUIGrammar.stem(.error, style: .monochrome), esc + "[1m┆" + esc + "[0m", "monochrome keeps bold, drops color")
check.expectEqual(TUIGrammar.stem(.idle, style: .monochrome), "◦", "monochrome quiet stem is bare")
for signal in canonicalFive {
    check.expectEqual(TUIGrammar.stem(signal, style: .plain), String(signal.tuiStem), "plain stem is bare glyph for \(signal.key)")
    check.expectEqual(TUIGrammar.cellWidth(of: signal.tuiStem), 1, "stem \(signal.key) is 1 cell")
    check.expectEqual(TUIGrammar.cellWidth(of: signal.tuiBar), 1, "bar \(signal.key) is 1 cell")
    check.expectEqual(TUIGrammar.stemLead(signal, style: .plain), String(signal.tuiStem) + " ", "stem lead adds 1 cell of breathing space")
}
check.expectEqual(TUIGrammar.focusIndicator(.working, style: .ansi16), esc + "[34m›" + esc + "[0m", "focus indicator in status color")
check.expectEqual(TUIGrammar.focusIndicator(.working, style: .monochrome), "›", "monochrome focus indicator bare")

// MARK: - Tight selection

check.expectEqual(TUIGrammar.tightSelection("  api-7 ", signal: .blocked(.auth), style: .ansi16),
                  "  " + esc + "[7;33mapi-7" + esc + "[0m ", "selection is tight; padding stays outside reverse span")
check.expectEqual(TUIGrammar.tightSelection("api-7", signal: .idle, style: .ansi16), esc + "[7mapi-7" + esc + "[0m", "idle selection plain reverse")
check.expectEqual(TUIGrammar.tightSelection("api-7", signal: .error, style: .monochrome), esc + "[7mapi-7" + esc + "[0m", "monochrome selection is bare reverse")
check.expectEqual(TUIGrammar.tightSelection(" api-7 ", signal: .error, style: .plain), " api-7 ", "plain selection emits no escapes")
check.expectEqual(TUIGrammar.tightSelection("   ", signal: .done, style: .ansi16), "   ", "whitespace-only selection emits nothing")
check.expectEqual(TUIGrammar.tightSelection("deployment-pipeline", signal: .working, style: .ansi16, maxCells: 8),
                  esc + "[7;34mdeploym…" + esc + "[0m", "selection truncates before wrapping")
check.expectEqual(TUIGrammar.tightSelection("漢字かな", signal: .done, style: .monochrome, maxCells: 5),
                  esc + "[7m漢字…" + esc + "[0m", "selection truncation is cell-aware")

// MARK: - Cell width

let widthCases: [(String, Int, String)] = [
    ("abc", 3, "ascii"),
    ("", 0, "empty"),
    ("漢字", 4, "CJK wide"),
    ("한국", 4, "Hangul syllables"),
    ("\u{1100}\u{1161}\u{11A8}", 2, "Hangul jamo cluster"),
    ("Ａ", 2, "fullwidth latin"),
    ("ｶ", 1, "halfwidth katakana"),
    ("cafe\u{301}", 4, "combining acute rides on base"),
    ("\u{301}", 0, "lone combining mark"),
    ("e\u{301}\u{302}\u{303}", 1, "stacked combining marks"),
    ("👍🏽", 2, "emoji + skin tone"),
    ("👨\u{200D}👩\u{200D}👧", 2, "ZWJ family"),
    ("🇯🇵", 2, "flag pair"),
    ("❤", 1, "text-default heart"),
    ("❤\u{FE0F}", 2, "VS16 heart"),
    ("⌚\u{FE0E}", 1, "VS15 watch"),
    ("1\u{FE0F}\u{20E3}", 2, "keycap"),
    ("\u{200B}", 0, "zero-width space"),
    ("\u{1B}", 0, "ESC control"),
    ("\t", 0, "tab control"),
    ("…", 1, "ellipsis"),
    ("─│┬┴›", 5, "hairline glyphs"),
]
for (text, width, label) in widthCases {
    check.expectEqual(TUIGrammar.cellWidth(text), width, "cellWidth \(label)")
}

do {
    for (name, table) in [("zeroWidthRanges", TUIGrammar.zeroWidthRanges), ("wideRanges", TUIGrammar.wideRanges)] {
        var sorted = true
        for i in 1..<table.count where table[i - 1].upperBound >= table[i].lowerBound { sorted = false }
        check.expect(sorted, "\(name) sorted and non-overlapping (binary search precondition)")
    }
}

// MARK: - Truncation

let truncCases: [(String, Int, String, String)] = [
    ("abc", 3, "abc", "fits untouched"),
    ("abcd", 3, "ab…", "ascii truncation"),
    ("abcd", 1, "…", "only ellipsis fits"),
    ("abcd", 0, "", "zero cells"),
    ("abcd", -1, "", "negative cells"),
    ("漢字かな", 5, "漢字…", "wide truncation exact"),
    ("漢字かな", 4, "漢…", "wide glyph never straddles edge"),
    ("漢字", 1, "…", "wide text into 1 cell"),
    ("cafe\u{301} society", 5, "cafe\u{301}…", "combining mark kept with base"),
    ("ab cdef", 4, "ab…", "trailing space trimmed before ellipsis"),
    ("a👨\u{200D}👩\u{200D}👧b", 4, "a👨\u{200D}👩\u{200D}👧b", "ZWJ text that fits is untouched"),
    ("a👨\u{200D}👩\u{200D}👧bc", 4, "a👨\u{200D}👩\u{200D}👧…", "ZWJ cluster kept whole"),
    ("👨\u{200D}👩\u{200D}👧xyz", 2, "…", "ZWJ cluster never split"),
    ("🇯🇵🇫🇷", 3, "🇯🇵…", "flag pair kept whole"),
]
for (text, cells, expected, label) in truncCases {
    let out = TUIGrammar.truncate(text, toCells: cells)
    check.expectEqual(out, expected, "truncate \(label)")
    check.expectEqual(out.unicodeScalars.map { $0.value }, expected.unicodeScalars.map { $0.value }, "truncate scalars \(label)")
}
check.expectEqual(TUIGrammar.truncate("漢字", toCells: 1, ellipsis: "……"), "", "ellipsis wider than budget is dropped")
check.expectEqual(TUIGrammar.truncate("abcdef", toCells: 4, ellipsis: ""), "abcd", "empty ellipsis hard cut")

do {
    let corpus = ["abc def ghi", "漢字かなカナ", "cafe\u{301}s ok", "👍🏽👨\u{200D}👩\u{200D}👧🇯🇵x", "mixed 漢 a\u{301} 🇫🇷 end", "\u{301}lead"]
    var bad = 0
    for text in corpus {
        for cells in 0...16 {
            let out = TUIGrammar.truncate(text, toCells: cells)
            if TUIGrammar.cellWidth(out) > cells { bad += 1 }
            let fitted = TUIGrammar.fit(text, toCells: cells)
            if TUIGrammar.cellWidth(fitted) != cells { bad += 1 }
        }
    }
    check.expectEqual(bad, 0, "truncate never exceeds and fit always equals requested cells")
}
check.expectEqual(TUIGrammar.fit("漢字かな", toCells: 4), "漢… ", "fit pads after wide truncation")
check.expectEqual(TUIGrammar.fit("ok", toCells: 4), "ok  ", "fit pads short text")

// MARK: - Report

print("swift-ledger: \(check.passed) passed, \(check.failures.count) failed")
for failure in check.failures { print("  FAIL " + failure) }
if !check.failures.isEmpty { fatalError("swift-ledger: \(check.failures.count) failure(s)") }
