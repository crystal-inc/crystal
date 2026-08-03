use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScalarSignature {
    pub params: Vec<(String, String)>,
    pub return_type: String,
}

pub fn exports() -> BTreeMap<String, ScalarSignature> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/wasm_api");
    let mut files = Vec::new();
    collect_rust_files(&root, &mut files);
    assert!(
        !files.is_empty(),
        "wasm_api module tree contains no Rust sources"
    );

    let mut exports = BTreeMap::new();
    for path in files {
        let source = fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
        for (name, signature) in parse_exports(&source) {
            assert!(
                exports.insert(name.clone(), signature).is_none(),
                "duplicate wasm export `{name}`"
            );
        }
    }
    exports
}

fn collect_rust_files(directory: &Path, files: &mut Vec<PathBuf>) {
    let entries = fs::read_dir(directory).unwrap_or_else(|error| {
        panic!("read wasm_api module tree {}: {error}", directory.display())
    });
    for entry in entries {
        let path = entry.expect("read wasm_api directory entry").path();
        if path.is_dir() {
            collect_rust_files(&path, files);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            files.push(path);
        }
    }
}

fn parse_exports(source: &str) -> Vec<(String, ScalarSignature)> {
    const ATTRIBUTE: &str = "#[no_mangle]";
    const DECLARATION: &str = "pub extern \"C\" fn ";

    let mut exports = Vec::new();
    let mut cursor = 0;
    while let Some(attribute_offset) = source[cursor..].find(ATTRIBUTE) {
        let after_attribute = cursor + attribute_offset + ATTRIBUTE.len();
        let declaration_offset = source[after_attribute..]
            .find(DECLARATION)
            .unwrap_or_else(|| panic!("no exported function after #[no_mangle]"));
        let declaration = after_attribute + declaration_offset + DECLARATION.len();
        let name_end = source[declaration..]
            .find(|character: char| !(character.is_alphanumeric() || character == '_'))
            .map(|offset| declaration + offset)
            .expect("exported function name terminator");
        let name = source[declaration..name_end].to_string();
        let params_start = source[name_end..]
            .find('(')
            .map(|offset| name_end + offset)
            .expect("exported function parameter list");
        let params_end = matching_delimiter(source, params_start, '(', ')');
        let body_start = source[params_end + 1..]
            .find('{')
            .map(|offset| params_end + 1 + offset)
            .expect("exported function body");
        let return_source = source[params_end + 1..body_start].trim();
        let return_type = return_source
            .strip_prefix("->")
            .map(normalize_rust_type)
            .unwrap_or_else(|| "void".to_string());
        let params = split_top_level(&source[params_start + 1..params_end], ',')
            .into_iter()
            .filter(|param| !param.trim().is_empty())
            .map(|param| {
                let (name, ty) = param.split_once(':').unwrap_or_else(|| {
                    panic!("parameter without type in export `{name}`: {param}")
                });
                (
                    name.trim().trim_start_matches('_').to_string(),
                    normalize_rust_type(ty),
                )
            })
            .collect();
        exports.push((
            name,
            ScalarSignature {
                params,
                return_type,
            },
        ));
        cursor = body_start + 1;
    }
    exports
}

fn matching_delimiter(source: &str, start: usize, open: char, close: char) -> usize {
    let mut depth = 0;
    for (offset, character) in source[start..].char_indices() {
        if character == open {
            depth += 1;
        } else if character == close {
            depth -= 1;
            if depth == 0 {
                return start + offset;
            }
        }
    }
    panic!("unterminated delimiter starting at byte {start}");
}

fn split_top_level(source: &str, separator: char) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let mut depth = 0;
    for (offset, character) in source.char_indices() {
        match character {
            '(' | '[' | '{' | '<' => depth += 1,
            ')' | ']' | '}' | '>' => depth -= 1,
            _ if character == separator && depth == 0 => {
                parts.push(&source[start..offset]);
                start = offset + character.len_utf8();
            }
            _ => {}
        }
    }
    parts.push(&source[start..]);
    parts
}

fn normalize_rust_type(source: &str) -> String {
    let compact: String = source
        .chars()
        .filter(|character| !character.is_whitespace())
        .collect();
    match compact.as_str() {
        "u8" | "u32" | "i32" | "usize" | "f32" | "f64" | "*constu8" => "number".to_string(),
        other => panic!("unsupported scalar Rust ABI type `{other}`"),
    }
}
