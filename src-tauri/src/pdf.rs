//! Writes the whole board as a PDF for reading and printing.
//!
//! The layout is made first, as a list of texts and bars for each sheet, and
//! then drawn. The fonts are Exo 2, which has Latin and Cyrillic letters.

use std::collections::BTreeMap;

use krilla::{
    color::rgb,
    geom::{PathBuilder, Point, Rect},
    metadata::Metadata,
    num::NormalizedF32,
    page::PageSettings,
    paint::Fill,
    text::{Font, TextDirection},
    Document,
};
use ttf_parser::Face;

use crate::store::Doc;

type Docs = BTreeMap<String, Doc>;
type Colour = [u8; 3];

const INK: Colour = [0x1E, 0x1F, 0x23];
const MUTE: Colour = [0x56, 0x57, 0x5D];
const HUES: [(&str, Colour); 6] = [
    ("green", [0x1A, 0x87, 0x3B]),
    ("red", [0xCF, 0x35, 0x31]),
    ("amber", [0xA0, 0x60, 0x00]),
    ("blue", [0x35, 0x57, 0xDB]),
    ("violet", [0x81, 0x45, 0xD1]),
    ("teal", [0x0B, 0x7C, 0x8A]),
];

/* ---------- what the board holds, in the order the window shows it ---------- */

#[derive(Debug, PartialEq)]
struct Page {
    name: String,
    colour: Colour,
    rows: Vec<Row>,
}

#[derive(Debug, PartialEq)]
struct Row {
    name: String,
    note: String,
    colour: Colour,
    columns: Vec<Column>,
}

#[derive(Debug, PartialEq)]
struct Column {
    name: String,
    /// Each card's text and note.
    cards: Vec<(String, String)>,
}

fn text(doc: &Doc, key: &str) -> String {
    let value = doc.get(key).and_then(|v| v.as_str());
    value.unwrap_or_default().trim().into()
}

fn number(doc: &Doc, key: &str) -> f64 {
    doc.get(key).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

/// The documents of one collection with their ids, in order.
fn sorted<'a>(docs: &'a Docs, collection: &str) -> Vec<(&'a str, &'a Doc)> {
    let mut found: Vec<_> = docs
        .iter()
        .filter_map(|(path, doc)| {
            let id = path.strip_prefix(collection)?.strip_prefix('/')?;
            Some((id, doc))
        })
        .collect();
    found.sort_by(|a, b| {
        let order = number(a.1, "order").total_cmp(&number(b.1, "order"));
        order.then(a.0.cmp(b.0))
    });
    found
}

fn hue(name: &str) -> Option<Colour> {
    HUES.iter().find(|(n, _)| *n == name).map(|(_, c)| *c)
}

/// A row's columns: their ids and titles.
fn columns(docs: &Docs, row: &str, page: &str) -> Vec<(i64, String)> {
    let shared = if page == "main" { "columns" } else { page };
    let doc = docs
        .get(&format!("board/{row}"))
        .or_else(|| docs.get(&format!("board/{shared}")));
    let ids: Vec<i64> = doc
        .and_then(|d| d.get("order")?.as_array())
        .map(|ids| ids.iter().filter_map(|id| id.as_i64()).collect())
        .filter(|ids: &Vec<i64>| !ids.is_empty())
        .unwrap_or_else(|| vec![0, 1, 2]);
    ids.into_iter()
        .map(|id| {
            let name = doc.map(|d| text(d, &format!("c{id}"))).unwrap_or_default();
            let usual = match id {
                0 => "Idea",
                1 => "Doing",
                2 => "Done",
                _ => "New column",
            };
            (id, if name.is_empty() { usual.into() } else { name })
        })
        .collect()
}

fn outline(docs: &Docs) -> Vec<Page> {
    let rows = sorted(docs, "apps");
    let cards = sorted(docs, "items");
    let saved = sorted(docs, "pages");
    let first = Doc::new();
    let mut pages: Vec<(&str, &Doc)> = Vec::new();
    if !saved.iter().any(|(id, _)| *id == "main") {
        pages.push(("main", &first));
    }
    let gone = |doc: &Doc| doc.get("gone").and_then(|v| v.as_bool()) == Some(true);
    pages.extend(saved.into_iter().filter(|(_, doc)| !gone(doc)));

    let row = |id: &str, doc: &Doc, page: &str| {
        let ids = columns(docs, id, page);
        let mut columns: Vec<Column> = ids
            .iter()
            .map(|(_, name)| Column {
                name: name.clone(),
                cards: Vec::new(),
            })
            .collect();
        for (_, card) in cards.iter().filter(|(_, card)| text(card, "app") == id) {
            // A card whose column is gone shows in the first one.
            let stage = card.get("stage").and_then(|v| v.as_i64());
            let at = ids.iter().position(|(id, _)| Some(*id) == stage);
            let card = (text(card, "title"), text(card, "note"));
            columns[at.unwrap_or(0)].cards.push(card);
        }
        let turn = (number(doc, "order").round().max(1.0) as usize - 1) % HUES.len();
        Row {
            name: text(doc, "name"),
            note: text(doc, "status"),
            colour: hue(&text(doc, "color")).unwrap_or(HUES[turn].1),
            columns,
        }
    };
    pages
        .into_iter()
        .map(|(id, doc)| Page {
            name: match text(doc, "name") {
                name if name.is_empty() => "Page 1".into(),
                name => name,
            },
            colour: hue(&text(doc, "color")).unwrap_or(INK),
            rows: rows
                .iter()
                .filter(|(_, doc)| match text(doc, "page") {
                    page if page.is_empty() => id == "main",
                    page => page == id,
                })
                .map(|(row_id, doc)| row(row_id, doc, id))
                .collect(),
        })
        .collect()
}

/* ---------- layout ---------- */

const WIDTH: f32 = 595.0;
const HEIGHT: f32 = 842.0;
const MARGIN: f32 = 50.0;
const BOTTOM: f32 = HEIGHT - 64.0;

#[derive(Clone, Copy)]
enum Weight {
    Regular,
    Bold,
}

enum Mark {
    Text(f32, f32, Weight, f32, Colour, String),
    Bar(f32, f32, f32, f32, Colour),
}

struct Typeface<'a> {
    face: Face<'a>,
    data: &'static [u8],
}

impl Typeface<'_> {
    fn new(data: &'static [u8]) -> Result<Self, String> {
        let face = Face::parse(data, 0).map_err(|e| e.to_string())?;
        Ok(Self { face, data })
    }

    fn wide(&self, letter: char, size: f32) -> f32 {
        let glyph = self.face.glyph_index(letter).unwrap_or_default();
        let advance = self.face.glyph_hor_advance(glyph).unwrap_or(0);
        f32::from(advance) * size / f32::from(self.face.units_per_em())
    }

    fn width(&self, text: &str, size: f32) -> f32 {
        text.chars().map(|c| self.wide(c, size)).sum()
    }

    /// Replaces what the font lacks, such as emoji, with a dot.
    fn known(&self, text: &str) -> String {
        let mut out = String::with_capacity(text.len());
        for letter in text.chars() {
            match letter {
                '\n' => out.push('\n'),
                c if c.is_whitespace() => out.push(' '),
                c if c.is_control() => {}
                // Joiners and variants belong to the letter before them.
                '\u{200B}'..='\u{200F}' | '\u{FE00}'..='\u{FE0F}' | '\u{1F3FB}'..='\u{1F3FF}' => {}
                c if self.face.glyph_index(c).is_some() => out.push(c),
                _ if out.ends_with('•') => {}
                _ => out.push('•'),
            }
        }
        out
    }

    /// Breaks a text into lines no wider than `room`.
    fn wrap(&self, text: &str, size: f32, room: f32) -> Vec<String> {
        let mut lines = Vec::new();
        for paragraph in self.known(text).split('\n') {
            let mut line = String::new();
            for word in paragraph.split(' ').filter(|w| !w.is_empty()) {
                let gap = if line.is_empty() { "" } else { " " };
                if self.width(&format!("{line}{gap}{word}"), size) <= room {
                    line.push_str(gap);
                    line.push_str(word);
                    continue;
                }
                if !line.is_empty() {
                    lines.push(std::mem::take(&mut line));
                }
                // A word longer than a whole line, such as a web address.
                for letter in word.chars() {
                    if self.width(&line, size) + self.wide(letter, size) > room {
                        lines.push(std::mem::take(&mut line));
                    }
                    line.push(letter);
                }
            }
            lines.push(line);
        }
        lines
    }
}

struct Layout<'a> {
    regular: Typeface<'a>,
    bold: Typeface<'a>,
    sheets: Vec<Vec<Mark>>,
    y: f32,
}

impl Layout<'_> {
    fn sheet(&mut self) {
        self.sheets.push(Vec::new());
        self.y = MARGIN;
    }

    /// Starts a new sheet if there is less than `space` left on this one.
    fn need(&mut self, space: f32) {
        if self.y + space > BOTTOM {
            self.sheet();
        }
    }

    fn mark(&mut self, mark: Mark) {
        if let Some(sheet) = self.sheets.last_mut() {
            sheet.push(mark);
        }
    }

    /// Writes a text over as many lines and sheets as it needs.
    fn write(&mut self, x: f32, weight: Weight, size: f32, colour: Colour, text: &str) {
        let face = match weight {
            Weight::Regular => &self.regular,
            Weight::Bold => &self.bold,
        };
        for line in face.wrap(text, size, WIDTH - MARGIN - x) {
            self.need(size * 1.4);
            self.y += size * 1.4;
            let y = self.y - size * 0.35;
            self.mark(Mark::Text(x, y, weight, size, colour, line));
        }
    }

    fn board(&mut self, pages: &[Page]) {
        for page in pages {
            self.sheet();
            self.write(MARGIN, Weight::Bold, 24.0, page.colour, &page.name);
            self.y += 10.0;
            if page.rows.is_empty() {
                self.write(MARGIN, Weight::Regular, 10.5, MUTE, "This page is empty.");
            }
            for row in &page.rows {
                self.row(row);
            }
        }
    }

    fn row(&mut self, row: &Row) {
        self.need(90.0);
        self.y += 8.0;
        let top = self.y;
        self.mark(Mark::Bar(MARGIN, top + 2.0, 4.0, 18.0, row.colour));
        self.write(MARGIN + 13.0, Weight::Bold, 15.0, INK, &row.name);
        if !row.note.is_empty() {
            self.write(MARGIN + 13.0, Weight::Regular, 10.0, MUTE, &row.note);
        }
        for column in &row.columns {
            self.need(44.0);
            self.y += 7.0;
            let title = format!("{} ({})", column.name, column.cards.len());
            self.write(MARGIN + 13.0, Weight::Bold, 10.5, row.colour, &title);
            for (at, (title, note)) in column.cards.iter().enumerate() {
                self.need(18.0);
                self.y += 2.0;
                let y = self.y + 10.5 * 1.05;
                let number = (at + 1).to_string();
                let x = MARGIN + 30.0 - self.bold.width(&number, 10.5);
                self.mark(Mark::Text(x, y, Weight::Bold, 10.5, row.colour, number));
                self.write(MARGIN + 38.0, Weight::Regular, 10.5, INK, title);
                if !note.is_empty() {
                    self.write(MARGIN + 38.0, Weight::Regular, 9.0, MUTE, note);
                }
            }
        }
        self.y += 14.0;
    }
}

/// The board as a PDF. `made` is the date and time to print on it.
pub fn render(docs: &Docs, made: &str) -> Result<Vec<u8>, String> {
    let mut layout = Layout {
        regular: Typeface::new(include_bytes!("../fonts/Exo2-Regular.ttf"))?,
        bold: Typeface::new(include_bytes!("../fonts/Exo2-SemiBold.ttf"))?,
        sheets: Vec::new(),
        y: 0.0,
    };
    layout.board(&outline(docs));
    let sheets = std::mem::take(&mut layout.sheets);
    let count = sheets.len();

    let font = |face: &Typeface| Font::new(face.data.into(), 0).ok_or("a font could not be read");
    let (regular, bold) = (font(&layout.regular)?, font(&layout.bold)?);
    let mut document = Document::new();
    document.set_metadata(Metadata::new().title(format!("Pure, {made}")));
    for (at, mut sheet) in sheets.into_iter().enumerate() {
        let (y, number) = (HEIGHT - 34.0, format!("{} / {count}", at + 1));
        let x = WIDTH - MARGIN - layout.regular.width(&number, 9.0);
        let made = format!("Pure, {made}");
        sheet.push(Mark::Text(MARGIN, y, Weight::Regular, 9.0, MUTE, made));
        sheet.push(Mark::Text(x, y, Weight::Regular, 9.0, MUTE, number));

        let size = PageSettings::from_wh(WIDTH, HEIGHT).ok_or("the page has no size")?;
        let mut page = document.start_page_with(size);
        let mut surface = page.surface();
        for mark in sheet {
            let (Mark::Text(.., [r, g, b], _) | Mark::Bar(.., [r, g, b])) = mark;
            surface.set_fill(Some(Fill {
                paint: rgb::Color::new(r, g, b).into(),
                opacity: NormalizedF32::ONE,
                rule: Default::default(),
            }));
            match mark {
                Mark::Text(x, y, weight, size, _, text) => {
                    let font = match weight {
                        Weight::Regular => &regular,
                        Weight::Bold => &bold,
                    };
                    let at = Point::from_xy(x, y);
                    surface.draw_text(at, font.clone(), size, &text, false, TextDirection::Auto);
                }
                Mark::Bar(x, y, w, h, _) => {
                    let mut path = PathBuilder::new();
                    if let Some(bar) = Rect::from_xywh(x, y, w, h) {
                        path.push_rect(bar);
                    }
                    if let Some(path) = path.finish() {
                        surface.draw_path(&path);
                    }
                }
            }
        }
        surface.finish();
        page.finish();
    }
    document
        .finish()
        .map_err(|e| format!("the PDF could not be made: {e:?}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn docs(value: Value) -> Docs {
        serde_json::from_value(value).unwrap()
    }

    fn names(row: &Row) -> Vec<(&str, Vec<&str>)> {
        row.columns
            .iter()
            .map(|c| {
                let cards = c.cards.iter().map(|(title, _)| title.as_str());
                (c.name.as_str(), cards.collect())
            })
            .collect()
    }

    #[test]
    fn shows_the_board_as_the_window_does() {
        let pages = outline(&docs(json!({
            "pages/main": {"name": "Книги", "order": 0, "color": "blue"},
            "pages/p2": {"name": "Home", "order": 1},
            "board/columns": {"c0": "Хочу", "c5": "Прочитано", "order": [0, 5]},
            "board/b": {"c0": "Own", "order": [0]},
            "apps/b": {"name": "Second", "order": 2},
            "apps/a": {"name": "First", "order": 1, "color": "teal", "page": "main"},
            "apps/c": {"name": "Kitchen", "order": 1, "page": "p2"},
            "items/2": {"app": "a", "stage": 5, "title": "Later", "order": 2},
            "items/1": {"app": "a", "stage": 5, "title": "Sooner", "order": 1.5},
            "items/3": {"app": "b", "stage": 77, "title": "Lost column", "order": 1}
        })));
        assert_eq!(pages.len(), 2);
        assert_eq!(
            (pages[0].name.as_str(), pages[0].colour),
            ("Книги", HUES[3].1)
        );
        let [first, second] = &pages[0].rows[..] else {
            panic!("two rows");
        };
        assert_eq!(
            names(first),
            [("Хочу", vec![]), ("Прочитано", vec!["Sooner", "Later"])]
        );
        assert_eq!((first.colour, second.colour), (HUES[5].1, HUES[1].1));
        assert_eq!(names(second), [("Own", vec!["Lost column"])]);
        assert_eq!(names(&pages[1].rows[0]).len(), 3);
    }

    #[test]
    fn a_removed_first_page_is_left_out() {
        let pages = outline(&docs(json!({
            "pages/main": {"name": "Old", "order": 0, "gone": true},
            "pages/p2": {"name": "Home", "order": 1}
        })));
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].name, "Home");
    }

    #[test]
    fn long_texts_wrap_and_run_over_several_sheets() {
        let mut board = docs(json!({"apps/a": {"name": "Row", "order": 1}}));
        for n in 0..120 {
            let title = format!(
                "{n} {} https://example.com/{}",
                "слово ".repeat(40),
                "a".repeat(200)
            );
            let card = json!({"app": "a", "stage": 0, "order": n, "title": title, "note": "one\n\ntwo 🎉"});
            board.insert(format!("items/{n}"), card.as_object().unwrap().clone());
        }
        let mut layout = Layout {
            regular: Typeface::new(include_bytes!("../fonts/Exo2-Regular.ttf")).unwrap(),
            bold: Typeface::new(include_bytes!("../fonts/Exo2-SemiBold.ttf")).unwrap(),
            sheets: Vec::new(),
            y: 0.0,
        };
        layout.board(&outline(&board));
        assert!(layout.sheets.len() > 10);
        for mark in layout.sheets.iter().flatten() {
            if let Mark::Text(x, y, _, size, _, text) = mark {
                assert!(x + layout.regular.width(text, *size) < WIDTH - MARGIN + 6.0);
                assert!(*y <= BOTTOM);
            }
        }
        let pdf = render(&board, "today").unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
    }

    #[test]
    fn an_empty_board_is_still_a_pdf() {
        assert!(render(&Docs::new(), "today").unwrap().starts_with(b"%PDF-"));
    }
}
