import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

// RUSTSEC-2024-0429. A version check cannot distinguish the GTK 3 backport
// from the vulnerable crates.io release. Check both resolution and source.
for (const project of [
  "src-tauri",
  "docs/audits/2026-11-01/tailwind4-ubuntu/reproduce/tauri",
]) {
  const dir = path.join(root, project);
  const manifest = fs.readFileSync(path.join(dir, "Cargo.toml"), "utf8");
  const lock = fs.readFileSync(path.join(dir, "Cargo.lock"), "utf8");
  const patches = manifest.split("[patch.crates-io]")[1]?.split(/^\[/mu)[0] ?? "";
  const relativePath = path.relative(dir, path.join(root, "vendor", "glib")).split(path.sep).join("/");
  assert.ok(patches.split(/\r?\n/u).includes(`glib = { path = "${relativePath}" }`), `${project} must use the GLib backport`);
  const glibPackages = lock.split("[[package]]").filter((entry) => /^name = "glib"$/mu.test(entry));
  assert.equal(glibPackages.length, 1, `Review the GLib backport if ${project} changes its Linux graph`);
  assert.match(glibPackages[0], /^version = "0\.18\.5"$/mu);
  assert.doesNotMatch(glibPackages[0], /^source =/mu, `${project} must resolve GLib locally`);
}
const variantIter = fs.readFileSync(path.join(root, "vendor", "glib", "src", "variant_iter.rs"));
assert.equal(
  createHash("sha256").update(variantIter).digest("hex"),
  "a0f5ee8acb8faa089bcdfbc9a57372609fce7654026ccef7d9a224d05a654ccc",
  "Review the VariantStrIter fix against vendor/glib/PATCH.md",
);

const libSource = fs.readFileSync(path.join(root, "src-tauri", "src", "lib.rs"), "utf8");
const handler = libSource.match(/generate_handler!\s*\[([\s\S]*?)\]/u);
assert.ok(handler, "Tauri invoke handler is missing");

const commands = handler[1]
  .split(",")
  .map((command) => command.trim())
  .filter(Boolean);

assert.deepEqual(commands, [
  "pick_file_paths",
  "describe_paths",
  "save_clipboard_files",
  "pick_output_folder",
  "create_temp_output_folder",
  "cleanup_temp_output_folder",
  "bootstrap_dependencies",
  "engine_statuses",
  "engines::damaged_resources",
  "engines::repair_resources",
  "start_conversion",
  "cancel_conversion",
  "estimate_output_size",
  "preview_source_image",
  "ocr::get_ocr_runtime_info",
  "ocr::recognize_image",
  "ocr::preview::preview_ocr_page",
  "ocr::cancel_ocr",
  "reveal_file",
  "open_external_url",
  "export_to_downloads",
  "export_to_folder",
  "export_batch_report",
  "export_ocr_text",
  "load_batch_recovery",
  "set_batch_recovery_enabled",
  "save_batch_recovery",
  "clear_batch_recovery",
  "window_theme::sync_window_theme",
]);

function rustFilesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return rustFilesUnder(entryPath);
    return entry.isFile() && entry.name.endsWith(".rs") ? [entryPath] : [];
  });
}

function normalizeSignature(value) {
  return value
    .replace(/\s+/gu, " ")
    .replace(/\s*([,:()<>])\s*/gu, "$1")
    .replace(/,\)/gu, ")")
    .trim();
}

function commandSignatures(source) {
  const signatures = [];
  let cursor = 0;
  while ((cursor = source.indexOf("#[tauri::command]", cursor)) >= 0) {
    const declarationStart = cursor + "#[tauri::command]".length;
    const declaration = source.slice(declarationStart);
    const functionMatch = declaration.match(/\b(async\s+)?fn\s+(\w+)\s*\(/u);
    assert.ok(functionMatch, "Tauri command declaration has an unsupported shape");
    const openParen = declarationStart + functionMatch.index + functionMatch[0].lastIndexOf("(");

    let depth = 0;
    let closeParen = openParen;
    for (; closeParen < source.length; closeParen += 1) {
      if (source[closeParen] === "(") depth += 1;
      if (source[closeParen] === ")" && (depth -= 1) === 0) {
        closeParen += 1;
        break;
      }
    }
    const bodyStart = source.indexOf("{", closeParen);
    assert.ok(bodyStart >= 0, `Tauri command ${functionMatch[2]} has no body`);
    const signature = `${functionMatch[1] ?? ""}fn ${functionMatch[2]}${source.slice(openParen, bodyStart)}`;
    signatures.push([functionMatch[2], normalizeSignature(signature)]);
    cursor = bodyStart + 1;
  }
  return signatures;
}

function duplicateCommandNames(entries) {
  const counts = new Map();
  for (const [name] of entries) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
    .sort();
}

assert.deepEqual(
  duplicateCommandNames([
    ["duplicate", "first"],
    ["duplicate", "second"],
  ]),
  ["duplicate"],
  "duplicate-command detection must remain active",
);

const actualSignatureEntries = rustFilesUnder(path.join(root, "src-tauri", "src")).flatMap(
  (filePath) => commandSignatures(fs.readFileSync(filePath, "utf8")),
);
assert.deepEqual(
  duplicateCommandNames(actualSignatureEntries),
  [],
  "Tauri command names must be unique before registration",
);
const actualSignatures = new Map(actualSignatureEntries);
const expectedSignatures = new Map([
  ["pick_file_paths", "async fn pick_file_paths()->CommandResult<Vec<String>>"],
  ["describe_paths", "async fn describe_paths(app:AppHandle,paths:Vec<String>,reader_only:Option<bool>)->CommandResult<ImportBatchResult>"],
  ["save_clipboard_files", "async fn save_clipboard_files(files:Vec<ClipboardFile>)->CommandResult<Vec<String>>"],
  ["pick_output_folder", "async fn pick_output_folder()->CommandResult<Option<String>>"],
  ["create_temp_output_folder", "fn create_temp_output_folder()->CommandResult<String>"],
  ["cleanup_temp_output_folder", "fn cleanup_temp_output_folder(folder:String)->CommandResult<bool>"],
  ["bootstrap_dependencies", "async fn bootstrap_dependencies(app:AppHandle)->CommandResult<DependencyBootstrap>"],
  ["repair_resources", "async fn repair_resources(app:tauri::AppHandle,install_visual_cpp:Option<bool>,scope:Option<crate::engines::RepairScope>)->Result<RepairReport,String>"],
  ["damaged_resources", "async fn damaged_resources(app:AppHandle)->Result<Vec<String>,String>"],
  ["engine_statuses", "fn engine_statuses(app:AppHandle)->Vec<ToolStatus>"],
  ["start_conversion", "async fn start_conversion(app:AppHandle,job:ConversionJob)->CommandResult<ConversionResult>"],
  ["cancel_conversion", "fn cancel_conversion(job_id:String,ocr_state:tauri::State<'_,ocr::OcrState>)->CommandResult<bool>"],
  ["estimate_output_size", "async fn estimate_output_size(app:AppHandle,request:SizeRequest)->CommandResult<SizeEstimate>"],
  ["preview_source_image", "async fn preview_source_image(app:AppHandle,path:String)->CommandResult<ImagePreview>"],
  ["get_ocr_runtime_info", "async fn get_ocr_runtime_info(app:AppHandle)->Result<OcrRuntimeInfoV1,String>"],
  ["recognize_image", "async fn recognize_image(app:AppHandle,state:State<'_,OcrState>,path:String,job_id:String)->Result<OcrDocumentResultV1,String>"],
  ["preview_ocr_page", "async fn preview_ocr_page(app:AppHandle,path:String,page:u32,thumbnail:Option<bool>,selection:Option<String>)->Result<PagePreview,String>"],
  ["cancel_ocr", "fn cancel_ocr(state:State<'_,OcrState>,job_id:String)->bool"],
  ["reveal_file", "fn reveal_file(file_path:String)->CommandResult<bool>"],
  ["open_external_url", "fn open_external_url(url:String)->CommandResult<bool>"],
  ["export_to_downloads", "fn export_to_downloads(file_paths:Vec<String>,output_dir:Option<String>,entries:Option<Vec<ExportEntryV1>>)->CommandResult<ExportResult>"],
  ["export_to_folder", "fn export_to_folder(file_paths:Vec<String>,destination_dir:String,output_dir:Option<String>,entries:Option<Vec<ExportEntryV1>>)->CommandResult<ExportResult>"],
  ["export_batch_report", "async fn export_batch_report(output_dir:String,destination_dir:String,rows:Vec<BatchReportRow>)->CommandResult<ExportResult>"],
  ["export_ocr_text", "async fn export_ocr_text(text:String,destination_dir:String)->CommandResult<ExportResult>"],
  ["load_batch_recovery", "async fn load_batch_recovery(app:AppHandle)->CommandResult<RecoveryState>"],
  ["set_batch_recovery_enabled", "async fn set_batch_recovery_enabled(app:AppHandle,enabled:bool)->CommandResult<RecoveryState>"],
  ["save_batch_recovery", "async fn save_batch_recovery(app:AppHandle,plan:RecoveryPlan)->CommandResult<usize>"],
  ["clear_batch_recovery", "async fn clear_batch_recovery(app:AppHandle)->CommandResult<bool>"],
  ["sync_window_theme", "fn sync_window_theme(window:WebviewWindow,preference:ThemePreference,background:String,foreground:String)->Result<(),String>"],
]);

assert.deepEqual(
  [...actualSignatures].sort(([left], [right]) => left.localeCompare(right)),
  [...expectedSignatures].sort(([left], [right]) => left.localeCompare(right)),
  "Tauri command parameter or return contracts changed",
);
assert.deepEqual(
  commands.map((command) => command.split("::").at(-1)).sort(),
  [...actualSignatures.keys()].sort(),
  "Every Tauri command must be registered exactly once",
);

const conversionEvents = fs.readFileSync(path.join(root, "src-tauri", "src", "converters", "orchestrator.rs"), "utf8");
const ocrEvents = fs.readFileSync(path.join(root, "src-tauri", "src", "ocr", "supervisor.rs"), "utf8");
assert.match(conversionEvents, /app\.emit\s*\(\s*"convert-progress"\s*,\s*ProgressPayload/u);
assert.match(ocrEvents, /app\.emit\s*\(\s*"ocr-progress"\s*,\s*progress/u);

console.log(`Rust public contracts passed: ${commands.length} typed Tauri commands and 2 emitted events.`);
