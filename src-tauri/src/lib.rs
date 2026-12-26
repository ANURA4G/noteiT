mod sync;
use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use pbkdf2::pbkdf2_hmac;
use rand::{rngs::OsRng, RngCore};
use rusqlite::{backup::Backup, params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    env,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
use tauri::{Manager, State};
use zeroize::{Zeroize, Zeroizing};

const NOTE_FORMAT_VERSION: u32 = 1;
const NOTE_ALGORITHM: &str = "AES-256-GCM";
const NOTE_AAD: &[u8] = b"NOTEit!:desktop:v1:noted-one";
const V1_DAY_NAME_AAD: &[u8] = b"NOTEit!:v1:day-name";
const V1_STORY_AAD: &[u8] = b"NOTEit!:v1:story";
const VERIFIER_CONTEXT: &[u8] = b"NOTEit!:v1:password-verifier";
const ANSWER_ITERATIONS: u32 = 310_000;
const ARGON_MEMORY_KIB: u32 = 65_536;
const ARGON_ITERATIONS: u32 = 3;
const ARGON_PARALLELISM: u32 = 1;
const MAX_STORY_LENGTH: usize = 500_000;
const MAX_NOTE_BYTES: u64 = 2_000_000;

struct AppState {
    database_path: PathBuf,
    vault_directory: PathBuf,
    legacy_snapshot_path: Option<PathBuf>,
    encryption_key: Mutex<Option<Zeroizing<Vec<u8>>>>,
    operation_lock: Mutex<()>,
    attempts: Mutex<AttemptState>,
}

#[derive(Default)]
struct AttemptState {
    failures: u32,
    lockouts: u32,
    blocked_until: Option<Instant>,
}

#[derive(Serialize)]
struct SecurityStatus {
    initialized: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UnlockResult {
    unlocked: bool,
    migrated_memories: usize,
    failed_migrations: usize,
}

#[derive(Serialize)]
struct ConfiguredStatus {
    configured: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuestionSetup {
    question_order: u8,
    question_text: String,
    answer: String,
}

#[derive(Serialize)]
struct QuestionList {
    questions: Vec<QuestionSummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct QuestionSummary {
    id: i64,
    question_order: u8,
    question_text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewNotedOne {
    date: String,
    day_name: String,
    story: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedNotedOne {
    id: String,
    memory_date: String,
}

#[derive(Serialize)]
struct MemoryList {
    memories: Vec<MemorySummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemorySummary {
    id: String,
    memory_date: String,
    unavailable: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedMemory {
    date: String,
    day_name: String,
    story: String,
}

impl Drop for OpenedMemory {
    fn drop(&mut self) {
        self.date.zeroize();
        self.day_name.zeroize();
        self.story.zeroize();
    }
}

#[derive(Serialize)]
struct OpenResult {
    valid: bool,
    memory: Option<OpenedMemory>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NotedOnePayload {
    version: u32,
    id: String,
    date: String,
    day_name: String,
    story: String,
    created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_source_id: Option<i64>,
}

impl Drop for NotedOnePayload {
    fn drop(&mut self) {
        self.id.zeroize();
        self.date.zeroize();
        self.day_name.zeroize();
        self.story.zeroize();
        self.created_at.zeroize();
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoteEnvelope {
    version: u32,
    algorithm: String,
    nonce: String,
    ciphertext: String,
}

struct SecurityRecord {
    salt: Vec<u8>,
    verifier: Vec<u8>,
    algorithm: String,
    iterations: u32,
    memory_kib: u32,
    parallelism: u32,
}

struct LegacyMemory {
    id: i64,
    memory_date: String,
    encrypted_day_name: String,
    day_name_iv: String,
    encrypted_story: String,
    story_iv: String,
    created_at: String,
}

#[derive(Default)]
struct MigrationResult {
    migrated: usize,
    failed: usize,
}

fn now_string() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .to_string()
}

fn open_database(path: &Path) -> Result<Connection, String> {
    let connection = Connection::open(path)
        .map_err(|error| format!("Could not open NOTEit! metadata: {error}"))?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|error| format!("Could not prepare NOTEit! metadata: {error}"))?;
    connection
        .pragma_update(None, "foreign_keys", "ON")
        .map_err(|error| format!("Could not prepare NOTEit! metadata: {error}"))?;
    Ok(connection)
}

fn initialize_database(path: &Path) -> Result<(), String> {
    let connection = open_database(path)?;
    connection
        .execute_batch(
            "
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS app_security (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              password_salt BLOB NOT NULL,
              password_verifier BLOB NOT NULL,
              kdf_algorithm TEXT NOT NULL,
              kdf_iterations INTEGER NOT NULL,
              kdf_memory_kib INTEGER NOT NULL DEFAULT 0,
              kdf_parallelism INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS security_questions (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              question_order INTEGER NOT NULL UNIQUE CHECK (question_order BETWEEN 1 AND 5),
              question_text TEXT NOT NULL CHECK (length(trim(question_text)) > 0),
              answer_salt BLOB NOT NULL,
              answer_verifier BLOB NOT NULL,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS app_settings (
              key TEXT PRIMARY KEY,
              value TEXT
            );
            CREATE TABLE IF NOT EXISTS migration_status (
              source_memory_id INTEGER PRIMARY KEY,
              desktop_file_id TEXT NOT NULL UNIQUE,
              migrated_at TEXT NOT NULL,
              verified INTEGER NOT NULL CHECK (verified = 1)
            );
            PRAGMA user_version = 1;
            ",
        )
        .map_err(|error| format!("Could not initialize NOTEit! metadata: {error}"))?;
    Ok(())
}

fn valid_date(value: &str) -> bool {
    if value.len() != 10 {
        return false;
    }
    let bytes = value.as_bytes();
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes
            .iter()
            .enumerate()
            .any(|(index, byte)| index != 4 && index != 7 && !byte.is_ascii_digit())
    {
        return false;
    }
    let year = value[0..4].parse::<u32>().unwrap_or(0);
    let month = value[5..7].parse::<u32>().unwrap_or(0);
    let day = value[8..10].parse::<u32>().unwrap_or(0);
    if year == 0 || !(1..=12).contains(&month) {
        return false;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let maximum = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    (1..=maximum).contains(&day)
}

fn normalize_answer(answer: &str) -> String {
    answer
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn verifier_from_material(material: &[u8]) -> Vec<u8> {
    let mut digest = Sha256::new();
    digest.update(&material[32..64]);
    digest.update(VERIFIER_CONTEXT);
    digest.finalize().to_vec()
}

fn derive_pbkdf2(password: &str, salt: &[u8], iterations: u32) -> (Zeroizing<Vec<u8>>, Vec<u8>) {
    let mut material = Zeroizing::new(vec![0_u8; 64]);
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, iterations, &mut material);
    let key = Zeroizing::new(material[0..32].to_vec());
    let verifier = verifier_from_material(&material);
    (key, verifier)
}

fn derive_argon2(
    password: &str,
    salt: &[u8],
    memory_kib: u32,
    iterations: u32,
    parallelism: u32,
) -> Result<(Zeroizing<Vec<u8>>, Vec<u8>), String> {
    let parameters = Params::new(memory_kib, iterations, parallelism, Some(64))
        .map_err(|_| "The password settings are invalid.".to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, parameters);
    let mut material = Zeroizing::new(vec![0_u8; 64]);
    argon
        .hash_password_into(password.as_bytes(), salt, &mut material)
        .map_err(|_| "NOTEit! could not derive the vault key.".to_string())?;
    let key = Zeroizing::new(material[0..32].to_vec());
    let verifier = verifier_from_material(&material);
    Ok((key, verifier))
}

fn read_security(connection: &Connection) -> Result<Option<SecurityRecord>, String> {
    connection
        .query_row(
            "SELECT password_salt, password_verifier, kdf_algorithm, kdf_iterations,
                    kdf_memory_kib, kdf_parallelism FROM app_security WHERE id = 1",
            [],
            |row| {
                Ok(SecurityRecord {
                    salt: row.get(0)?,
                    verifier: row.get(1)?,
                    algorithm: row.get(2)?,
                    iterations: row.get(3)?,
                    memory_kib: row.get(4)?,
                    parallelism: row.get(5)?,
                })
            },
        )
        .optional()
        .map_err(|error| format!("Could not read NOTEit! security settings: {error}"))
}

fn derive_for_security(
    password: &str,
    security: &SecurityRecord,
) -> Result<(Zeroizing<Vec<u8>>, Vec<u8>), String> {
    match security.algorithm.as_str() {
        "argon2id" => derive_argon2(
            password,
            &security.salt,
            security.memory_kib,
            security.iterations,
            security.parallelism,
        ),
        "pbkdf2-sha256" => Ok(derive_pbkdf2(password, &security.salt, security.iterations)),
        _ => Err("This NOTEit! password format is not supported.".into()),
    }
}

fn unlocked_key(state: &AppState) -> Result<Zeroizing<Vec<u8>>, String> {
    let guard = state
        .encryption_key
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    guard
        .as_ref()
        .map(|key| Zeroizing::new(key.to_vec()))
        .ok_or_else(|| "NOTEit! is locked. Please open it again.".to_string())
}

pub(crate) fn random_id() -> String {
    let mut bytes = [0_u8; 16];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn encrypt_payload(payload: &NotedOnePayload, key: &[u8]) -> Result<Vec<u8>, String> {
    let plaintext = Zeroizing::new(
        serde_json::to_vec(payload)
            .map_err(|_| "Could not prepare this NotedOne for safekeeping.".to_string())?,
    );
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| "The NOTEit! vault key is invalid.".to_string())?;
    let mut nonce = [0_u8; 12];
    OsRng.fill_bytes(&mut nonce);
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: &plaintext,
                aad: NOTE_AAD,
            },
        )
        .map_err(|_| "Could not encrypt this NotedOne.".to_string())?;
    serde_json::to_vec(&NoteEnvelope {
        version: NOTE_FORMAT_VERSION,
        algorithm: NOTE_ALGORITHM.to_string(),
        nonce: BASE64.encode(nonce),
        ciphertext: BASE64.encode(ciphertext),
    })
    .map_err(|_| "Could not prepare the encrypted NotedOne file.".to_string())
}

fn read_note(path: &Path, key: &[u8]) -> Result<NotedOnePayload, String> {
    let metadata =
        fs::metadata(path).map_err(|_| "This NotedOne file could not be read.".to_string())?;
    if metadata.len() == 0 || metadata.len() > MAX_NOTE_BYTES {
        return Err("This NotedOne file is unavailable.".into());
    }
    let bytes = fs::read(path).map_err(|_| "This NotedOne file could not be read.".to_string())?;
    let envelope: NoteEnvelope = serde_json::from_slice(&bytes)
        .map_err(|_| "This NotedOne file appears damaged.".to_string())?;
    if envelope.version != NOTE_FORMAT_VERSION || envelope.algorithm != NOTE_ALGORITHM {
        return Err("This NotedOne file uses an unsupported format.".into());
    }
    let nonce = BASE64
        .decode(envelope.nonce)
        .map_err(|_| "This NotedOne file appears damaged.".to_string())?;
    if nonce.len() != 12 {
        return Err("This NotedOne file appears damaged.".into());
    }
    let ciphertext = BASE64
        .decode(envelope.ciphertext)
        .map_err(|_| "This NotedOne file appears damaged.".to_string())?;
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| "The NOTEit! vault key is invalid.".to_string())?;
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &ciphertext,
                    aad: NOTE_AAD,
                },
            )
            .map_err(|_| "This NotedOne could not be decrypted.".to_string())?,
    );
    let payload: NotedOnePayload = serde_json::from_slice(&plaintext)
        .map_err(|_| "This NotedOne file appears damaged.".to_string())?;
    if payload.version != NOTE_FORMAT_VERSION {
        return Err("This NotedOne payload uses an unsupported format.".into());
    }
    let expected_id = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if payload.id != expected_id {
        return Err("This NotedOne file identity does not match.".into());
    }
    Ok(payload)
}

fn write_note_atomic(
    vault_directory: &Path,
    key: &[u8],
    payload: &NotedOnePayload,
) -> Result<PathBuf, String> {
    fs::create_dir_all(vault_directory)
        .map_err(|_| "Could not create the private vault folder.".to_string())?;
    let final_path = vault_directory.join(format!("{}.note", payload.id));
    if final_path.exists() {
        return Err("Could not choose a unique NotedOne file name.".into());
    }
    let pending_path = vault_directory.join(format!("{}.pending", random_id()));
    let encrypted = encrypt_payload(payload, key)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&pending_path)
        .map_err(|_| "Could not prepare the encrypted NotedOne file.".to_string())?;
    file.write_all(&encrypted)
        .map_err(|_| "Could not write the encrypted NotedOne file.".to_string())?;
    file.sync_all()
        .map_err(|_| "Could not finish the encrypted NotedOne file.".to_string())?;
    drop(file);
    fs::rename(&pending_path, &final_path)
        .map_err(|_| "Could not place the NotedOne into its vault.".to_string())?;

    let verified = read_note(&final_path, key)?;
    if verified.id != payload.id
        || verified.date != payload.date
        || verified.day_name != payload.day_name
        || verified.story != payload.story
        || verified.legacy_source_id != payload.legacy_source_id
    {
        return Err("The encrypted NotedOne did not pass verification.".into());
    }
    Ok(final_path)
}

fn decrypt_v1_text(
    ciphertext: &str,
    iv: &str,
    key: &[u8],
    aad: &[u8],
) -> Result<Zeroizing<String>, String> {
    let nonce = BASE64
        .decode(iv)
        .map_err(|_| "Legacy IV is damaged.".to_string())?;
    let encrypted = BASE64
        .decode(ciphertext)
        .map_err(|_| "Legacy ciphertext is damaged.".to_string())?;
    if nonce.len() != 12 {
        return Err("Legacy IV is damaged.".into());
    }
    let cipher =
        Aes256Gcm::new_from_slice(key).map_err(|_| "Legacy key is invalid.".to_string())?;
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &encrypted,
                    aad,
                },
            )
            .map_err(|_| "A legacy NotedOne could not be decrypted.".to_string())?,
    );
    String::from_utf8(plaintext.to_vec())
        .map(Zeroizing::new)
        .map_err(|_| "A legacy NotedOne contains invalid text.".to_string())
}

fn is_valid_note_id(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn find_existing_legacy_copy(vault_directory: &Path, key: &[u8], source_id: i64) -> Option<String> {
    let entries = fs::read_dir(vault_directory).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("note") {
            continue;
        }
        if let Ok(payload) = read_note(&path, key) {
            if payload.legacy_source_id == Some(source_id) {
                return Some(payload.id.clone());
            }
        }
    }
    None
}

fn migrate_legacy_memories(state: &AppState, key: &[u8]) -> Result<MigrationResult, String> {
    let Some(snapshot_path) = state.legacy_snapshot_path.as_ref() else {
        return Ok(MigrationResult::default());
    };
    let source = Connection::open_with_flags(snapshot_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("Could not read the preserved V1 database: {error}"))?;
    let mut statement = source
        .prepare(
            "SELECT id, memory_date, encrypted_day_name, day_name_iv,
                    encrypted_story, story_iv, created_at FROM memories ORDER BY id",
        )
        .map_err(|error| format!("Could not read preserved V1 NotedOnes: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(LegacyMemory {
                id: row.get(0)?,
                memory_date: row.get(1)?,
                encrypted_day_name: row.get(2)?,
                day_name_iv: row.get(3)?,
                encrypted_story: row.get(4)?,
                story_iv: row.get(5)?,
                created_at: row.get(6)?,
            })
        })
        .map_err(|error| format!("Could not read preserved V1 NotedOnes: {error}"))?;
    let memories = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not read preserved V1 NotedOnes: {error}"))?;
    drop(statement);

    let connection = open_database(&state.database_path)?;
    let mut result = MigrationResult::default();
    for memory in memories {
        let already_migrated: bool = connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM migration_status WHERE source_memory_id = ?)",
                [memory.id],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if already_migrated {
            continue;
        }

        if let Some(existing_id) = find_existing_legacy_copy(&state.vault_directory, key, memory.id)
        {
            if connection
                .execute(
                    "INSERT OR IGNORE INTO migration_status
                     (source_memory_id, desktop_file_id, migrated_at, verified) VALUES (?, ?, ?, 1)",
                    params![memory.id, existing_id, now_string()],
                )
                .is_ok()
            {
                result.migrated += 1;
            } else {
                result.failed += 1;
            }
            continue;
        }

        let migrated = (|| -> Result<(), String> {
            let day_name = decrypt_v1_text(
                &memory.encrypted_day_name,
                &memory.day_name_iv,
                key,
                V1_DAY_NAME_AAD,
            )?;
            let story =
                decrypt_v1_text(&memory.encrypted_story, &memory.story_iv, key, V1_STORY_AAD)?;
            let id = random_id();
            let payload = NotedOnePayload {
                version: NOTE_FORMAT_VERSION,
                id: id.clone(),
                date: memory.memory_date.clone(),
                day_name: day_name.to_string(),
                story: story.to_string(),
                created_at: memory.created_at.clone(),
                legacy_source_id: Some(memory.id),
            };
            write_note_atomic(&state.vault_directory, key, &payload)?;
            connection
                .execute(
                    "INSERT INTO migration_status
                     (source_memory_id, desktop_file_id, migrated_at, verified) VALUES (?, ?, ?, 1)",
                    params![memory.id, id, now_string()],
                )
                .map_err(|error| format!("Could not mark a verified migration: {error}"))?;
            Ok(())
        })();
        if let Err(ref error) = migrated {
            eprintln!("Failed to migrate a legacy NotedOne: {error}");
            result.failed += 1;
        } else {
            result.migrated += 1;
        }
    }
    Ok(result)
}

fn verify_question(
    connection: &Connection,
    state: &AppState,
    question_id: i64,
    answer: &str,
) -> Result<bool, String> {
    let mut attempts = state
        .attempts
        .lock()
        .map_err(|_| "The private question gate is busy.".to_string())?;
    if attempts
        .blocked_until
        .is_some_and(|until| until > Instant::now())
    {
        return Err("That does not feel right. Take a moment and try again.".into());
    }
    attempts.blocked_until = None;

    let stored = connection
        .query_row(
            "SELECT answer_salt, answer_verifier FROM security_questions WHERE id = ?",
            [question_id],
            |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, Vec<u8>>(1)?)),
        )
        .optional()
        .map_err(|_| "That answer could not be checked.".to_string())?;
    let Some((salt, expected)) = stored else {
        return Ok(false);
    };
    let normalized = Zeroizing::new(normalize_answer(answer));
    let mut actual = Zeroizing::new(vec![0_u8; expected.len()]);
    pbkdf2_hmac::<Sha256>(normalized.as_bytes(), &salt, ANSWER_ITERATIONS, &mut actual);
    let valid = actual.ct_eq(&expected).into();
    if valid {
        *attempts = AttemptState::default();
    } else {
        attempts.failures += 1;
        if attempts.failures >= 3 {
            let seconds = 30_u64
                .saturating_mul(1_u64 << attempts.lockouts.min(3))
                .min(300);
            attempts.failures = 0;
            attempts.lockouts += 1;
            attempts.blocked_until = Some(Instant::now() + Duration::from_secs(seconds));
        }
    }
    Ok(valid)
}

#[tauri::command]
fn security_status(state: State<'_, AppState>) -> Result<SecurityStatus, String> {
    let connection = open_database(&state.database_path)?;
    Ok(SecurityStatus {
        initialized: read_security(&connection)?.is_some(),
    })
}

#[tauri::command]
fn setup_vault(password: String, state: State<'_, AppState>) -> Result<UnlockResult, String> {
    let password = Zeroizing::new(password);
    if password.chars().count() < 10 || password.chars().count() > 1_024 {
        return Err("Choose at least 10 characters—a longer phrase is even better.".into());
    }
    let _guard = state
        .operation_lock
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    let connection = open_database(&state.database_path)?;
    if read_security(&connection)?.is_some() {
        return Err("NOTEit! has already been set up.".into());
    }
    let mut salt = [0_u8; 16];
    OsRng.fill_bytes(&mut salt);
    let (key, verifier) = derive_argon2(
        &password,
        &salt,
        ARGON_MEMORY_KIB,
        ARGON_ITERATIONS,
        ARGON_PARALLELISM,
    )?;
    connection
        .execute(
            "INSERT INTO app_security
             (id, password_salt, password_verifier, kdf_algorithm, kdf_iterations,
              kdf_memory_kib, kdf_parallelism, created_at)
             VALUES (1, ?, ?, 'argon2id', ?, ?, ?, ?)",
            params![
                salt.as_slice(),
                verifier,
                ARGON_ITERATIONS,
                ARGON_MEMORY_KIB,
                ARGON_PARALLELISM,
                now_string()
            ],
        )
        .map_err(|error| format!("Could not save NOTEit! security settings: {error}"))?;
    *state
        .encryption_key
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())? = Some(key);
    Ok(UnlockResult {
        unlocked: true,
        migrated_memories: 0,
        failed_migrations: 0,
    })
}

#[tauri::command]
fn unlock_vault(password: String, state: State<'_, AppState>) -> Result<UnlockResult, String> {
    let password = Zeroizing::new(password);
    let _guard = state
        .operation_lock
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    let connection = open_database(&state.database_path)?;
    let security = read_security(&connection)?
        .ok_or_else(|| "NOTEit! has not been set up yet.".to_string())?;
    let (key, actual_verifier) = derive_for_security(&password, &security)?;
    if !bool::from(actual_verifier.ct_eq(&security.verifier)) {
        return Err("That password does not open this place.".into());
    }
    *state
        .encryption_key
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())? =
        Some(Zeroizing::new(key.to_vec()));
    let migration = migrate_legacy_memories(&state, &key)?;
    Ok(UnlockResult {
        unlocked: true,
        migrated_memories: migration.migrated,
        failed_migrations: migration.failed,
    })
}

#[tauri::command]
fn lock_vault(state: State<'_, AppState>) -> Result<(), String> {
    let mut key = state
        .encryption_key
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    if let Some(mut current) = key.take() {
        current.zeroize();
    }
    *state
        .attempts
        .lock()
        .map_err(|_| "The private question gate is busy.".to_string())? = AttemptState::default();
    Ok(())
}

#[tauri::command]
fn security_questions_status(state: State<'_, AppState>) -> Result<ConfiguredStatus, String> {
    let connection = open_database(&state.database_path)?;
    let count: i64 = connection
        .query_row("SELECT COUNT(*) FROM security_questions", [], |row| {
            row.get(0)
        })
        .map_err(|error| format!("Could not read private questions: {error}"))?;
    Ok(ConfiguredStatus {
        configured: count == 5,
    })
}

#[tauri::command]
fn setup_security_questions(
    payload: Vec<QuestionSetup>,
    state: State<'_, AppState>,
) -> Result<ConfiguredStatus, String> {
    if payload.len() != 5 {
        return Err("Exactly five private questions are required.".into());
    }
    for (index, question) in payload.iter().enumerate() {
        if question.question_order as usize != index + 1
            || question.question_text.trim().is_empty()
            || question.question_text.trim().chars().count() > 500
            || question.answer.trim().is_empty()
            || question.answer.chars().count() > 1_000
        {
            return Err("Each private question and answer must be complete.".into());
        }
    }
    unlocked_key(&state)?;
    let mut connection = open_database(&state.database_path)?;
    let transaction = connection
        .transaction()
        .map_err(|error| format!("Could not prepare private questions: {error}"))?;
    let count: i64 = transaction
        .query_row("SELECT COUNT(*) FROM security_questions", [], |row| {
            row.get(0)
        })
        .map_err(|error| format!("Could not read private questions: {error}"))?;
    if count != 0 {
        return Err("Private questions have already been configured.".into());
    }
    for question in payload {
        let answer = Zeroizing::new(question.answer);
        let normalized = Zeroizing::new(normalize_answer(&answer));
        let mut salt = [0_u8; 16];
        OsRng.fill_bytes(&mut salt);
        let mut verifier = Zeroizing::new([0_u8; 32]);
        pbkdf2_hmac::<Sha256>(
            normalized.as_bytes(),
            &salt,
            ANSWER_ITERATIONS,
            &mut *verifier,
        );
        transaction
            .execute(
                "INSERT INTO security_questions
                 (question_order, question_text, answer_salt, answer_verifier, created_at)
                 VALUES (?, ?, ?, ?, ?)",
                params![
                    question.question_order,
                    question.question_text.trim(),
                    salt.as_slice(),
                    verifier.as_slice(),
                    now_string()
                ],
            )
            .map_err(|error| format!("Could not save private questions: {error}"))?;
    }
    transaction
        .commit()
        .map_err(|error| format!("Could not finish private-question setup: {error}"))?;
    Ok(ConfiguredStatus { configured: true })
}

#[tauri::command]
fn list_security_questions(state: State<'_, AppState>) -> Result<QuestionList, String> {
    unlocked_key(&state)?;
    let connection = open_database(&state.database_path)?;
    let mut statement = connection
        .prepare(
            "SELECT id, question_order, question_text
             FROM security_questions ORDER BY question_order",
        )
        .map_err(|error| format!("Could not read private questions: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(QuestionSummary {
                id: row.get(0)?,
                question_order: row.get(1)?,
                question_text: row.get(2)?,
            })
        })
        .map_err(|error| format!("Could not read private questions: {error}"))?;
    let questions = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Could not read private questions: {error}"))?;
    if questions.len() != 5 {
        return Err("Private questions have not been configured yet.".into());
    }
    Ok(QuestionList { questions })
}

#[tauri::command]
fn save_noted_one(
    payload: NewNotedOne,
    state: State<'_, AppState>,
) -> Result<SavedNotedOne, String> {
    if !valid_date(&payload.date)
        || payload.day_name.trim().is_empty()
        || payload.day_name.chars().count() > 500
        || payload.story.trim().is_empty()
        || payload.story.chars().count() > MAX_STORY_LENGTH
    {
        return Err("Give this NotedOne a valid date, name, and story.".into());
    }
    let _guard = state
        .operation_lock
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    let key = unlocked_key(&state)?;
    let id = random_id();
    let memory_date = payload.date.clone();
    let noted_one = NotedOnePayload {
        version: NOTE_FORMAT_VERSION,
        id: id.clone(),
        date: payload.date,
        day_name: payload.day_name.trim().to_string(),
        story: payload.story.trim().to_string(),
        created_at: now_string(),
        legacy_source_id: None,
    };
    write_note_atomic(&state.vault_directory, &key, &noted_one)?;
    Ok(SavedNotedOne { id, memory_date })
}

#[tauri::command]
fn list_noted_ones(state: State<'_, AppState>) -> Result<MemoryList, String> {
    let _guard = state
        .operation_lock
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    let key = unlocked_key(&state)?;
    let entries = fs::read_dir(&state.vault_directory)
        .map_err(|_| "Could not read the private NotedOnes folder.".to_string())?;
    let mut memories = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("note") {
            continue;
        }
        let id = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("unavailable")
            .to_string();
        match read_note(&path, &key) {
            Ok(payload) => memories.push(MemorySummary {
                id,
                memory_date: payload.date.clone(),
                unavailable: false,
            }),
            Err(_) => memories.push(MemorySummary {
                id,
                memory_date: String::new(),
                unavailable: true,
            }),
        }
    }
    memories.sort_by(|left, right| {
        right
            .memory_date
            .cmp(&left.memory_date)
            .then_with(|| right.id.cmp(&left.id))
    });
    Ok(MemoryList { memories })
}

#[tauri::command]
fn open_noted_one(
    memory_id: String,
    question_id: i64,
    answer: String,
    state: State<'_, AppState>,
) -> Result<OpenResult, String> {
    if !is_valid_note_id(&memory_id) || question_id < 1 || answer.chars().count() > 1_000 {
        return Err("That NotedOne could not be opened.".into());
    }
    let answer = Zeroizing::new(answer);
    let connection = open_database(&state.database_path)?;
    if !verify_question(&connection, &state, question_id, &answer)? {
        return Ok(OpenResult {
            valid: false,
            memory: None,
        });
    }
    let _guard = state
        .operation_lock
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    let key = unlocked_key(&state)?;
    let path = state.vault_directory.join(format!("{memory_id}.note"));
    let payload = read_note(&path, &key)?;
    Ok(OpenResult {
        valid: true,
        memory: Some(OpenedMemory {
            date: payload.date.clone(),
            day_name: payload.day_name.clone(),
            story: payload.story.clone(),
        }),
    })
}

#[tauri::command]
fn delete_noted_one(
    memory_id: String,
    question_id: i64,
    answer: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if !is_valid_note_id(&memory_id) || question_id < 1 || answer.chars().count() > 1_000 {
        return Err("That NotedOne could not be removed.".into());
    }
    let answer = Zeroizing::new(answer);
    let connection = open_database(&state.database_path)?;
    if !verify_question(&connection, &state, question_id, &answer)? {
        return Err("That answer does not feel right. The NotedOne has not been removed.".into());
    }
    let _guard = state
        .operation_lock
        .lock()
        .map_err(|_| "The NOTEit! vault is busy.".to_string())?;
    // Confirm vault is still unlocked after acquiring the lock
    let _key = unlocked_key(&state)?;
    let path = state.vault_directory.join(format!("{memory_id}.note"));
    if !path.exists() {
        // Already gone — treat as success so the UI can move on
        return Ok(());
    }
    // Securely overwrite the file contents with zeros before unlinking,
    // so the ciphertext cannot be recovered from unallocated disk sectors.
    let file_length = fs::metadata(&path)
        .map_err(|_| "The NotedOne file could not be read before removal.".to_string())?
        .len();
    if file_length > 0 && file_length <= MAX_NOTE_BYTES {
        let zeros = vec![0_u8; file_length as usize];
        let overwrite_result = OpenOptions::new()
            .write(true)
            .truncate(false)
            .open(&path)
            .and_then(|mut f| {
                use std::io::Write;
                f.write_all(&zeros)?;
                f.sync_all()
            });
        // If overwrite fails we still delete — the encrypted file is meaningless without the key
        let _ = overwrite_result;
    }
    fs::remove_file(&path)
        .map_err(|_| "The NotedOne file could not be removed.".to_string())?;
    Ok(())
}

fn find_legacy_database() -> Option<PathBuf> {
    if let Ok(configured) = env::var("NOTEIT_LEGACY_DATABASE") {
        let path = PathBuf::from(configured);
        if path.is_file() {
            return Some(path);
        }
    }
    env::current_dir()
        .ok()
        .map(|current| current.join("server").join("database").join("notedones.db"))
        .filter(|path| path.is_file())
}

fn create_legacy_snapshot(source_path: &Path, destination_path: &Path) -> Result<(), String> {
    if destination_path.exists() {
        return Ok(());
    }
    let parent = destination_path
        .parent()
        .ok_or_else(|| "The legacy backup location is invalid.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Could not create the legacy backup folder: {error}"))?;
    let source = Connection::open_with_flags(source_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("Could not open the V1 database read-only: {error}"))?;
    let mut destination = Connection::open(destination_path)
        .map_err(|error| format!("Could not create the V1 database snapshot: {error}"))?;
    let backup = Backup::new(&source, &mut destination)
        .map_err(|error| format!("Could not start the V1 database snapshot: {error}"))?;
    backup
        .run_to_completion(32, Duration::from_millis(25), None)
        .map_err(|error| format!("Could not finish the V1 database snapshot: {error}"))?;
    drop(backup);
    let integrity: String = destination
        .pragma_query_value(None, "integrity_check", |row| row.get(0))
        .map_err(|error| format!("Could not verify the V1 database snapshot: {error}"))?;
    if integrity != "ok" {
        return Err("The V1 database snapshot did not pass verification.".into());
    }
    Ok(())
}

fn table_exists(connection: &Connection, table: &str) -> bool {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?)",
            [table],
            |row| row.get(0),
        )
        .unwrap_or(false)
}

fn import_legacy_metadata(snapshot_path: &Path, database_path: &Path) -> Result<(), String> {
    let source = Connection::open_with_flags(snapshot_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("Could not read the preserved V1 metadata: {error}"))?;
    let mut destination = open_database(database_path)?;
    let transaction = destination
        .transaction()
        .map_err(|error| format!("Could not prepare V1 metadata migration: {error}"))?;
    let has_security: bool = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM app_security WHERE id = 1)",
            [],
            |row| row.get(0),
        )
        .unwrap_or(false);
    if !has_security && table_exists(&source, "app_security") {
        let legacy = source
            .query_row(
                "SELECT password_salt, password_verifier, kdf_iterations, created_at
                 FROM app_security WHERE id = 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, u32>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| format!("Could not read V1 password metadata: {error}"))?;
        if let Some((salt, verifier, iterations, created_at)) = legacy {
            let salt = BASE64
                .decode(salt)
                .map_err(|_| "The V1 password salt is damaged.".to_string())?;
            let verifier = BASE64
                .decode(verifier)
                .map_err(|_| "The V1 password verifier is damaged.".to_string())?;
            transaction
                .execute(
                    "INSERT INTO app_security
                     (id, password_salt, password_verifier, kdf_algorithm, kdf_iterations,
                      kdf_memory_kib, kdf_parallelism, created_at)
                     VALUES (1, ?, ?, 'pbkdf2-sha256', ?, 0, 0, ?)",
                    params![salt, verifier, iterations, created_at],
                )
                .map_err(|error| format!("Could not copy V1 password metadata: {error}"))?;
        }
    }
    let question_count: i64 = transaction
        .query_row("SELECT COUNT(*) FROM security_questions", [], |row| {
            row.get(0)
        })
        .unwrap_or(0);
    if question_count == 0 && table_exists(&source, "security_questions") {
        let mut statement = source
            .prepare(
                "SELECT id, question_order, question_text, answer_salt, answer_verifier, created_at
                 FROM security_questions ORDER BY question_order",
            )
            .map_err(|error| format!("Could not read V1 private questions: {error}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, u8>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                ))
            })
            .map_err(|error| format!("Could not read V1 private questions: {error}"))?;
        for row in rows {
            let (id, order, text, salt, verifier, created_at) =
                row.map_err(|error| format!("Could not read a V1 private question: {error}"))?;
            let salt = BASE64
                .decode(salt)
                .map_err(|_| "A V1 answer salt is damaged.".to_string())?;
            let verifier = BASE64
                .decode(verifier)
                .map_err(|_| "A V1 answer verifier is damaged.".to_string())?;
            transaction
                .execute(
                    "INSERT INTO security_questions
                     (id, question_order, question_text, answer_salt, answer_verifier, created_at)
                     VALUES (?, ?, ?, ?, ?, ?)",
                    params![id, order, text, salt, verifier, created_at],
                )
                .map_err(|error| format!("Could not copy a V1 private question: {error}"))?;
        }
    }
    transaction
        .commit()
        .map_err(|error| format!("Could not finish V1 metadata migration: {error}"))?;
    Ok(())
}

fn initialize_storage(app: &tauri::App) -> Result<AppState, Box<dyn std::error::Error>> {
    let data_directory = app.path().app_data_dir()?;
    let vault_directory = data_directory.join("vault");
    let database_path = data_directory.join("noteit.db");
    fs::create_dir_all(&vault_directory)?;
    initialize_database(&database_path).map_err(std::io::Error::other)?;

    let snapshot_path = data_directory.join("legacy-v1").join("notedones.db");
    let legacy_snapshot_path = if snapshot_path.exists() {
        Some(snapshot_path)
    } else if let Some(source_path) = find_legacy_database() {
        create_legacy_snapshot(&source_path, &snapshot_path).map_err(std::io::Error::other)?;
        Some(snapshot_path)
    } else {
        None
    };
    if let Some(path) = legacy_snapshot_path.as_ref() {
        import_legacy_metadata(path, &database_path).map_err(std::io::Error::other)?;
    }

    Ok(AppState {
        database_path,
        vault_directory,
        legacy_snapshot_path,
        encryption_key: Mutex::new(None),
        operation_lock: Mutex::new(()),
        attempts: Mutex::new(AttemptState::default()),
    })
}

#[tauri::command]
async fn start_sync_server(state: tauri::State<'_, AppState>) -> Result<sync::SyncInfo, String> {
    let unlocked = {
        let guard = state.encryption_key.lock().unwrap();
        guard.clone()
    };
    if unlocked.is_none() {
        return Err("Vault must be unlocked to sync.".into());
    }
    sync::start_server(state.vault_directory.clone())
        .await
        .map_err(|error| format!("Failed to start sync server: {error}"))
}

#[tauri::command]
async fn get_raw_note(
    id: String,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<u8>, String> {
    if !is_valid_note_id(&id) {
        return Err("Invalid note ID".into());
    }
    let path = state.vault_directory.join(format!("{}.note", id));
    fs::read(&path).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_raw_note(
    id: String,
    bytes: Vec<u8>,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    if !is_valid_note_id(&id) {
        return Err("Invalid note ID".into());
    }
    let path = state.vault_directory.join(format!("{}.note", id));
    if !path.exists() {
        fs::write(&path, bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(initialize_storage(app)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            security_status,
            setup_vault,
            unlock_vault,
            lock_vault,
            security_questions_status,
            setup_security_questions,
            list_security_questions,
            save_noted_one,
            list_noted_ones,
            open_noted_one,
            delete_noted_one,
            start_sync_server,
            get_raw_note,
            save_raw_note,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NOTEit!");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_directory(name: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = env::temp_dir().join(format!("noteit-{name}-{unique}"));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn encrypt_v1(value: &str, key: &[u8], aad: &[u8]) -> (String, String) {
        let cipher = Aes256Gcm::new_from_slice(key).unwrap();
        let mut nonce = [0_u8; 12];
        OsRng.fill_bytes(&mut nonce);
        let ciphertext = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: value.as_bytes(),
                    aad,
                },
            )
            .unwrap();
        (BASE64.encode(ciphertext), BASE64.encode(nonce))
    }

    #[test]
    fn validates_calendar_dates() {
        assert!(valid_date("2024-02-29"));
        assert!(valid_date("2026-08-08"));
        assert!(!valid_date("2025-02-29"));
        assert!(!valid_date("2026-13-01"));
    }

    #[test]
    fn note_file_contains_no_plaintext_and_round_trips() {
        let directory = temp_directory("note-roundtrip");
        let key = [7_u8; 32];
        let id = random_id();
        let payload = NotedOnePayload {
            version: 1,
            id: id.clone(),
            date: "2026-08-08".into(),
            day_name: "A private title".into(),
            story: "A very private story".into(),
            created_at: "created".into(),
            legacy_source_id: None,
        };
        let path = write_note_atomic(&directory, &key, &payload).unwrap();
        let bytes = fs::read(&path).unwrap();
        let text = String::from_utf8_lossy(&bytes);
        assert!(!text.contains("2026-08-08"));
        assert!(!text.contains("A private title"));
        assert!(!text.contains("A very private story"));
        let opened = read_note(&path, &key).unwrap();
        assert_eq!(opened.story, payload.story);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn migration_copies_verifies_and_never_changes_v1_database() {
        let directory = temp_directory("migration");
        let source_path = directory.join("notedones.db");
        let snapshot_path = directory
            .join("desktop")
            .join("legacy-v1")
            .join("notedones.db");
        let database_path = directory.join("desktop").join("noteit.db");
        let vault_directory = directory.join("desktop").join("vault");
        fs::create_dir_all(&vault_directory).unwrap();
        let password = "a long private password";
        let salt = [3_u8; 16];
        let (key, verifier) = derive_pbkdf2(password, &salt, 310_000);
        {
            let source = Connection::open(&source_path).unwrap();
            source.execute_batch(
                "CREATE TABLE app_security (id INTEGER PRIMARY KEY, password_salt TEXT NOT NULL,
                 password_verifier TEXT NOT NULL, kdf_iterations INTEGER NOT NULL, created_at TEXT NOT NULL);
                 CREATE TABLE security_questions (id INTEGER PRIMARY KEY, question_order INTEGER NOT NULL,
                 question_text TEXT NOT NULL, answer_salt TEXT NOT NULL, answer_verifier TEXT NOT NULL,
                 created_at TEXT NOT NULL);
                 CREATE TABLE memories (id INTEGER PRIMARY KEY, memory_date TEXT NOT NULL,
                 encrypted_day_name TEXT NOT NULL, day_name_iv TEXT NOT NULL,
                 encrypted_story TEXT NOT NULL, story_iv TEXT NOT NULL, created_at TEXT NOT NULL);"
            ).unwrap();
            source
                .execute(
                    "INSERT INTO app_security VALUES (1, ?, ?, 310000, 'created')",
                    params![BASE64.encode(salt), BASE64.encode(verifier)],
                )
                .unwrap();
            let (day, day_iv) = encrypt_v1("Remembered Day", &key, V1_DAY_NAME_AAD);
            let (story, story_iv) = encrypt_v1("Preserved story", &key, V1_STORY_AAD);
            source
                .execute(
                    "INSERT INTO memories VALUES (1, '2026-08-08', ?, ?, ?, ?, 'created')",
                    params![day, day_iv, story, story_iv],
                )
                .unwrap();
        }
        let source_before = fs::read(&source_path).unwrap();
        create_legacy_snapshot(&source_path, &snapshot_path).unwrap();
        initialize_database(&database_path).unwrap();
        import_legacy_metadata(&snapshot_path, &database_path).unwrap();
        let state = AppState {
            database_path: database_path.clone(),
            vault_directory: vault_directory.clone(),
            legacy_snapshot_path: Some(snapshot_path),
            encryption_key: Mutex::new(Some(Zeroizing::new(key.to_vec()))),
            operation_lock: Mutex::new(()),
            attempts: Mutex::new(AttemptState::default()),
        };
        let first = migrate_legacy_memories(&state, &key).unwrap();
        let second = migrate_legacy_memories(&state, &key).unwrap();
        assert_eq!(first.migrated, 1);
        assert_eq!(first.failed, 0);
        assert_eq!(second.migrated, 0);
        assert_eq!(fs::read(&source_path).unwrap(), source_before);
        assert_eq!(fs::read_dir(&vault_directory).unwrap().count(), 1);
        let metadata = open_database(&database_path).unwrap();
        let markers: i64 = metadata
            .query_row("SELECT COUNT(*) FROM migration_status", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(markers, 1);
        assert!(!table_exists(&metadata, "memories"));
        drop(metadata);
        drop(state);
        fs::remove_dir_all(directory).unwrap();
    }
}
