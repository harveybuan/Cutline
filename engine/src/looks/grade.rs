//! Grades the user keeps: every value of the colour effect, and the tables it uses.
use super::{keep_table, set};
use filmcraft_project::{EffectInstance, ParamValue, Project, find_effect};
use filmcraft_time::Tick;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

/// Where the effect keeps the table of a camera.
const CAMERA: &str = "input_lut";

struct Table {
    name: String,
    format: String,
    text: Arc<str>,
}
pub struct Grade {
    values: BTreeMap<String, ParamValue>,
    tables: BTreeMap<String, Table>,
}

pub fn write(name: &str, e: &EffectInstance, p: &Project, at: Tick) -> Value {
    let values: BTreeMap<&String, ParamValue> = e
        .params
        .iter()
        .map(|(id, v)| (id, v.value_at(at)))
        .collect();
    let used = |id: &str| {
        let name = format!("lib:{id}");
        values
            .values()
            .any(|v| matches!(v, ParamValue::Text(t) if *t == name))
    };
    let tables: serde_json::Map<String, Value> = p
        .luts
        .iter()
        .filter(|l| used(&l.id))
        .map(|l| {
            let kept = json!({"name": l.name, "format": l.format, "text": &*l.text});
            (format!("lib:{}", l.id), kept)
        })
        .collect();
    json!({"cutlineGrade": 1, "name": name, "values": values, "tables": tables})
}
fn open(path: &Path) -> Result<Value, String> {
    let what = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !what.is_file()
        || what.len() > 4 * super::files::LARGEST
        || path.extension().is_none_or(|e| e != "json")
    {
        return Err("This is not a grade.".into());
    }
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if value["cutlineGrade"] != 1 {
        return Err("This grade is from a newer Cutline.".into());
    }
    Ok(value)
}
pub fn name(path: &Path) -> Result<String, String> {
    let value = open(path)?;
    Ok(value["name"]
        .as_str()
        .ok_or("This grade has no name.")?
        .into())
}
pub fn read(path: &Path) -> Result<Grade, String> {
    let value = open(path)?;
    let known = find_effect(super::GRADING).ok_or("The colour tools are missing.")?;
    let known = known.instance();
    // Only values the effect has, of the kind it has them. Everything else is left out.
    let values = value["values"].as_object().into_iter().flatten();
    let values = values.filter_map(|(id, v)| {
        let v: ParamValue = serde_json::from_value(v.clone()).ok()?;
        let has = &known.params.get(id)?.value;
        (std::mem::discriminant(has) == std::mem::discriminant(&v)).then(|| (id.clone(), v))
    });
    let tables = value["tables"].as_object().into_iter().flatten();
    let tables = tables.filter_map(|(id, t)| {
        let text = |name: &str| t[name].as_str();
        let (format, body) = (text("format")?, text("text")?);
        super::files::parse(format, body, 0).ok()?;
        let table = Table {
            name: text("name")?.into(),
            format: format.into(),
            text: body.into(),
        };
        Some((id.clone(), table))
    });
    Ok(Grade {
        values: values.collect(),
        tables: tables.collect(),
    })
}
impl Grade {
    /// Masks stay, because they belong to the picture and not to its colours. So does the camera
    /// conversion of the clip: its own table, or none when its file is `read_as_log` already.
    pub fn put_on(&self, e: &mut EffectInstance, p: &mut Project, read_as_log: bool) {
        let on = |v: Option<&ParamValue>| v != Some(&ParamValue::Bool(false));
        let works = super::converts(e) && on(e.param("basic_on").map(|v| &v.value));
        let own = e.params.get(CAMERA).filter(|_| works).cloned();
        let known = find_effect(super::GRADING);
        if let Some(fresh) = &known {
            e.params = fresh.instance().params;
        }
        // The table only works while its section is on. One the grade has off then does nothing else.
        let idle = own.is_some() && !on(self.values.get("basic_on"));
        let group = |id: &str| known.as_ref()?.param(id)?.group;
        for (id, value) in &self.values {
            let stays = id == CAMERA && (read_as_log || own.is_some());
            if stays || idle && group(id) == group(CAMERA) {
                continue;
            }
            let value =
                match value {
                    ParamValue::Text(t) if t.starts_with("lib:") => {
                        let table = self.tables.get(t);
                        // Without its table, naming it would only give an error for every frame.
                        ParamValue::Text(table.map_or_else(String::new, |t| {
                            keep_table(p, &t.name, &t.format, &t.text)
                        }))
                    }
                    other => other.clone(),
                };
            set(e, id, value);
        }
        if let Some(own) = own.filter(|_| !read_as_log) {
            e.params.insert(CAMERA.into(), own);
        }
    }
}
