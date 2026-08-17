use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScalarSignature {
    pub params: Vec<(String, String)>,
    pub return_type: String,
}

pub fn exports() -> BTreeMap<String, ScalarSignature> {
    exports_under(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"))
}

pub fn exports_under(root: &Path) -> BTreeMap<String, ScalarSignature> {
    let mut files = Vec::new();
    collect_rust_files(root, &mut files);
    assert!(
        !files.is_empty(),
        "source tree {} contains no Rust sources",
        root.display()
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
    let entries = fs::read_dir(directory)
        .unwrap_or_else(|error| panic!("read source tree {}: {error}", directory.display()));
    for entry in entries {
        let path = entry.expect("read source directory entry").path();
        if path.is_dir() {
            collect_rust_files(&path, files);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            files.push(path);
        }
    }
}

fn parse_exports(source: &str) -> Vec<(String, ScalarSignature)> {
    let tokens = lex(source);
    let mut exports = Vec::new();
    let mut cursor = 0;

    while cursor + 1 < tokens.len() {
        if tokens[cursor] != "#" || tokens[cursor + 1] != "[" {
            cursor += 1;
            continue;
        }
        let attribute_end = matching_token(&tokens, cursor + 1, "[", "]");
        if !tokens[cursor + 2..attribute_end]
            .iter()
            .any(|token| token == "no_mangle")
        {
            cursor = attribute_end + 1;
            continue;
        }

        let mut declaration = attribute_end + 1;
        while tokens.get(declaration).is_some_and(|token| token == "#")
            && tokens
                .get(declaration + 1)
                .is_some_and(|token| token == "[")
        {
            declaration = matching_token(&tokens, declaration + 1, "[", "]") + 1;
        }
        let fn_index = (declaration..tokens.len())
            .take_while(|index| !matches!(tokens[*index].as_str(), ";" | "{"))
            .find(|index| tokens[*index] == "fn")
            .unwrap_or_else(|| panic!("no exported function after no_mangle attribute"));
        assert!(
            tokens[declaration..fn_index]
                .iter()
                .any(|token| token == "pub")
                && tokens[declaration..fn_index]
                    .iter()
                    .any(|token| token == "extern")
                && tokens[declaration..fn_index]
                    .iter()
                    .any(|token| token == "\"C\""),
            "no_mangle function must be public extern C"
        );

        let name = tokens
            .get(fn_index + 1)
            .filter(|token| is_identifier(token))
            .unwrap_or_else(|| panic!("exported function name missing"))
            .clone();
        let params_start = (fn_index + 2..tokens.len())
            .find(|index| tokens[*index] == "(")
            .expect("exported function parameter list");
        let params_end = matching_token(&tokens, params_start, "(", ")");
        let params = split_parameters(&tokens[params_start + 1..params_end], &name);

        let mut return_end = params_end + 1;
        while return_end < tokens.len() && !matches!(tokens[return_end].as_str(), "{" | "where") {
            return_end += 1;
        }
        let return_type = if tokens.get(params_end + 1).is_some_and(|token| token == "-")
            && tokens.get(params_end + 2).is_some_and(|token| token == ">")
        {
            normalize_rust_type(&tokens[params_end + 3..return_end])
        } else {
            "void".to_string()
        };
        exports.push((
            name,
            ScalarSignature {
                params,
                return_type,
            },
        ));
        cursor = return_end + 1;
    }

    exports
}

fn split_parameters(tokens: &[String], export_name: &str) -> Vec<(String, String)> {
    let mut params = Vec::new();
    let mut start = 0;
    let mut depth = 0i32;
    for index in 0..=tokens.len() {
        let separator = index == tokens.len() || (tokens[index] == "," && depth == 0);
        if separator {
            let param = &tokens[start..index];
            if !param.is_empty() {
                let colon = param
                    .iter()
                    .position(|token| token == ":")
                    .unwrap_or_else(|| panic!("parameter without type in export `{export_name}`"));
                let name = param[..colon]
                    .iter()
                    .rev()
                    .find(|token| is_identifier(token))
                    .unwrap_or_else(|| panic!("parameter name missing in export `{export_name}`"))
                    .trim_start_matches('_')
                    .to_string();
                params.push((name, normalize_rust_type(&param[colon + 1..])));
            }
            start = index + 1;
            continue;
        }
        match tokens[index].as_str() {
            "(" | "[" | "{" | "<" => depth += 1,
            ")" | "]" | "}" | ">" => depth -= 1,
            _ => {}
        }
    }
    params
}

fn matching_token(tokens: &[String], start: usize, open: &str, close: &str) -> usize {
    let mut depth = 0;
    for (index, token) in tokens.iter().enumerate().skip(start) {
        if token == open {
            depth += 1;
        } else if token == close {
            depth -= 1;
            if depth == 0 {
                return index;
            }
        }
    }
    panic!("unterminated `{open}` delimiter")
}

fn is_identifier(token: &str) -> bool {
    token
        .chars()
        .next()
        .is_some_and(|character| character == '_' || character.is_ascii_alphabetic())
        && token
            .chars()
            .all(|character| character == '_' || character.is_ascii_alphanumeric())
}

fn normalize_rust_type(tokens: &[String]) -> String {
    let compact = tokens.join("");
    match compact.as_str() {
        // A type missing from this list does not fail one export — it panics the parser
        // before any parity is checked, so the whole guard goes quiet while still
        // reporting as a test. `*consti32` (`node_export_geometry`) did exactly that.
        // Add a type here in the same change that introduces it to the export surface.
        "u8" | "u32" | "i32" | "usize" | "f32" | "f64" | "*constu8" | "*consti32" => {
            "number".to_string()
        }
        other => panic!("unsupported scalar Rust ABI type `{other}`"),
    }
}

fn lex(source: &str) -> Vec<String> {
    let bytes = source.as_bytes();
    let mut tokens = Vec::new();
    let mut cursor = 0;
    while cursor < bytes.len() {
        if bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        } else if bytes[cursor..].starts_with(b"//") {
            cursor += 2;
            while cursor < bytes.len() && bytes[cursor] != b'\n' {
                cursor += 1;
            }
        } else if bytes[cursor..].starts_with(b"/*") {
            cursor += 2;
            let mut depth = 1;
            while cursor < bytes.len() && depth > 0 {
                if bytes[cursor..].starts_with(b"/*") {
                    depth += 1;
                    cursor += 2;
                } else if bytes[cursor..].starts_with(b"*/") {
                    depth -= 1;
                    cursor += 2;
                } else {
                    cursor += 1;
                }
            }
        } else if bytes[cursor] == b'"' {
            let start = cursor;
            cursor += 1;
            while cursor < bytes.len() {
                if bytes[cursor] == b'\\' {
                    cursor += 2;
                } else if bytes[cursor] == b'"' {
                    cursor += 1;
                    break;
                } else {
                    cursor += 1;
                }
            }
            tokens.push(source[start..cursor].to_string());
        } else if bytes[cursor] == b'_' || bytes[cursor].is_ascii_alphabetic() {
            let start = cursor;
            cursor += 1;
            while cursor < bytes.len()
                && (bytes[cursor] == b'_' || bytes[cursor].is_ascii_alphanumeric())
            {
                cursor += 1;
            }
            tokens.push(source[start..cursor].to_string());
        } else {
            tokens.push((bytes[cursor] as char).to_string());
            cursor += 1;
        }
    }
    tokens
}
