use crate::engine_distribution::ManifestEngine;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibreOfficeProfile {
    profile_id: String,
    source_archive_sha256: String,
    archive_sha256: String,
    installed_size_bytes: u64,
}

pub(super) struct ArchiveSpec {
    pub sha256: String,
    pub installed_size_bytes: u64,
    pub cache_key: Option<String>,
}

pub(super) fn archive_spec(engine: &ManifestEngine) -> Result<ArchiveSpec, String> {
    if engine.id != "libreoffice" || engine.platform != "windows-x64" {
        return Ok(ArchiveSpec {
            sha256: engine.sha256.clone(),
            installed_size_bytes: engine.installed_size_bytes,
            cache_key: None,
        });
    }
    let profile: LibreOfficeProfile =
        serde_json::from_str(include_str!("../../windows-libreoffice-profile.json"))
            .map_err(|_| "Profil LibreOffice embarqué invalide.".to_string())?;
    spec_for_profile(engine, profile)
}

fn spec_for_profile(
    engine: &ManifestEngine,
    profile: LibreOfficeProfile,
) -> Result<ArchiveSpec, String> {
    if !engine
        .sha256
        .eq_ignore_ascii_case(&profile.source_archive_sha256)
        || profile.archive_sha256.len() != 64
        || !profile
            .archive_sha256
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
        || profile.profile_id != "windows-headless-v1"
        || profile.installed_size_bytes == 0
    {
        return Err("Le profil LibreOffice ne correspond pas au moteur verrouillé.".to_string());
    }
    Ok(ArchiveSpec {
        cache_key: Some(profile.archive_sha256.clone()),
        sha256: profile.archive_sha256,
        installed_size_bytes: profile.installed_size_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // A native package contains only its own platform's engines. Keep the
    // Windows profile fixture independent of the manifest selected by the host.
    fn windows_office() -> ManifestEngine {
        ManifestEngine {
            id: "libreoffice".into(),
            display_name: "LibreOffice".into(),
            mode: crate::engines::EngineMode::Advanced,
            version: "compatible".into(),
            platform: "windows-x64".into(),
            archive_type: crate::engine_distribution::ArchiveType::Zip,
            download_url: String::new(),
            sha256: "dcd78e44960098bb34ed2db3d752087f1a5975ed7e8ea8938afadf2b571a4801".into(),
            compressed_size_bytes: 483_796_141,
            installed_size_bytes: 1_513_332_017,
            binary_paths: vec!["program/soffice.exe".into()],
            health_check: String::new(),
            license_name: "MPL-2.0".into(),
            license_url: None,
            published: true,
            required: true,
            dependencies: vec![],
        }
    }

    #[test]
    fn staged_office_matches_its_platform_policy() {
        let manifest = crate::engine_distribution::load_manifest().unwrap();
        let mut offices = manifest
            .engines
            .iter()
            .filter(|e| e.id == "libreoffice")
            .peekable();
        assert!(offices.peek().is_some(), "missing LibreOffice entry");
        for engine in offices {
            let spec = archive_spec(engine).unwrap();
            if engine.platform == "windows-x64" {
                assert!(spec.cache_key.is_some());
                assert!(spec.installed_size_bytes < engine.installed_size_bytes);
            } else {
                assert_eq!(spec.sha256, engine.sha256);
                assert_eq!(spec.installed_size_bytes, engine.installed_size_bytes);
                assert!(spec.cache_key.is_none());
            }
        }
    }

    #[test]
    fn bundled_profile_uses_its_own_verified_archive_and_cache() {
        let engine = windows_office();
        let spec = archive_spec(&engine).unwrap();
        assert_ne!(spec.sha256, engine.sha256);
        assert_eq!(spec.cache_key.as_deref(), Some(spec.sha256.as_str()));
        assert!(spec.installed_size_bytes < engine.installed_size_bytes);
    }

    #[test]
    fn profile_rejects_an_unrelated_distribution_archive() {
        let mut engine = windows_office();
        engine.sha256 = "0".repeat(64);
        assert!(archive_spec(&engine).is_err());
    }

    #[test]
    fn another_platform_keeps_its_original_distribution_identity() {
        let mut engine = windows_office();
        for platform in ["linux-x64", "macos-aarch64"] {
            engine.platform = platform.to_string();
            let spec = archive_spec(&engine).unwrap();
            assert_eq!(spec.sha256, engine.sha256);
            assert_eq!(spec.installed_size_bytes, engine.installed_size_bytes);
            assert!(spec.cache_key.is_none());
        }
    }
}
