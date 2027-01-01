use crate::scene::versioned::ScenePin;

use super::RenderState;

#[cfg(feature = "blood")]
pub(crate) mod blood_eviction;
#[cfg(feature = "blood")]
pub(in crate::render::engine) mod discovery_host;

pub use pinned_assets::{AssetRegistration, PinnedAssetView};
pub use pinned_fonts::{FontKey, FontRegistration, PinnedFontView};

impl RenderState {
    pub fn pin_scene(&self) -> ScenePin {
        self.pool.pin()
    }

    pub fn pinned_assets<'a>(&'a self, pin: &ScenePin) -> PinnedAssetView<'a> {
        self.assets.pinned(pin)
    }

    pub fn pinned_fonts<'a>(&'a self, pin: &ScenePin) -> PinnedFontView<'a> {
        self.fonts.pinned(pin)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Weak};

    use crate::scene::shapes_pool::ShapesPool;
    use crate::scene::versioned::PinRegistry;
    use crate::scene::Shape;

    use super::pinned_assets::{AssetRegistration, AssetStore};
    use super::pinned_fonts::{
        FontExportSnapshotCursor, FontExportSnapshotStep, FontKey, FontRegistration,
        FontResourceStore,
    };

    fn asset(bytes: &[u8]) -> Arc<AssetRegistration> {
        Arc::new(AssetRegistration::encoded(bytes.to_vec()))
    }

    fn font(id: u32, weight: u32, flags: u8) -> Arc<FontRegistration> {
        Arc::new(FontRegistration::new(
            FontKey::new(id, weight, 0),
            include_bytes!("../../../text/text_fonts/Inter-Regular.ttf").to_vec(),
            flags,
        ))
    }

    #[test]
    fn assets_resolve_register_replace_and_remove_across_two_pins() {
        let registry = PinRegistry::new();
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let first = asset(b"first");
        assets.register(7, first.clone(), None);
        let older = registry.pin();

        let second = asset(b"second");
        assets.register(7, second.clone(), None);
        let newer = registry.pin();
        assert!(assets.remove(7).is_some());

        let old_read = assets.pinned(&older).get(7).expect("older registration");
        assert!(Arc::ptr_eq(old_read, &first));
        assert_eq!(old_read.encoded_bytes(), Some(b"first".as_slice()));
        let new_read = assets.pinned(&newer).get(7).expect("newer registration");
        assert!(Arc::ptr_eq(new_read, &second));
        assert_eq!(new_read.encoded_bytes(), Some(b"second".as_slice()));
        assert!(assets.live_registration(7).is_none());

        let rgba = AssetRegistration::rgba(vec![1, 2, 3, 4], 1, 1);
        assert_eq!(rgba.rgba_source(), Some((&[1, 2, 3, 4][..], 1, 1)));
    }

    #[test]
    fn asset_creation_after_pin_is_absent_and_live_reads_newest() {
        let registry = PinRegistry::new();
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let before_creation = registry.pin();
        let created = asset(b"created");

        assets.register(9, created.clone(), None);

        assert!(assets.pinned(&before_creation).get(9).is_none());
        assert!(Arc::ptr_eq(
            assets.live_registration(9).expect("live registration"),
            &created,
        ));
    }

    #[test]
    fn asset_history_releases_stale_payloads_and_skips_no_pin_retention() {
        let registry = PinRegistry::new();
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let first = asset(b"first");
        let stale: Weak<AssetRegistration> = Arc::downgrade(&first);
        assets.register(1, first.clone(), None);
        drop(first);
        let pin = registry.pin();

        assets.register(1, asset(b"second"), None);
        assert_eq!(assets.history_len_for_test(), 1);
        assert!(stale.upgrade().is_some());
        drop(pin);
        assert_eq!(assets.history_len_for_test(), 0);
        assert!(stale.upgrade().is_none());

        let live = assets
            .live_registration(1)
            .expect("live registration")
            .clone();
        let unretained = Arc::downgrade(&live);
        drop(live);
        assets.register(1, asset(b"third"), None);
        assert_eq!(assets.history_len_for_test(), 0);
        assert!(unretained.upgrade().is_none());
        assert!(assets.remove(99).is_none());
    }

    #[test]
    fn cache_changes_do_not_change_the_asset_registration_selected_by_a_pin() {
        let registry = PinRegistry::new();
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let retained = asset(b"retained");
        assets.register(5, retained.clone(), None);
        let pin = registry.pin();
        assets.register(5, asset(b"live"), None);

        let live_cache = assets.get_mut(&5).expect("live cache entry");
        live_cache.mipmapped = true;
        live_cache.upload_px = (64, 32);
        live_cache.last_used = 41;

        let pinned = assets.pinned(&pin).get(5).expect("pinned registration");
        assert!(Arc::ptr_eq(pinned, &retained));
        assert_eq!(pinned.encoded_bytes(), Some(b"retained".as_slice()));
    }

    #[test]
    fn fonts_resolve_register_replace_and_remove_across_two_pins() {
        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let key = FontKey::new(4, 500, 0);
        let first = font(4, 500, 1);
        assert!(fonts.register(first.clone()));
        let older = registry.pin();

        let second = font(4, 500, 2);
        assert!(fonts.register(second.clone()));
        let newer = registry.pin();
        assert!(fonts.remove(key));

        let old_read = fonts.pinned(&older).get(key).expect("older registration");
        assert!(Arc::ptr_eq(old_read, &first));
        assert_eq!(old_read.flags(), 1);
        assert_eq!(old_read.alias(), "4-500-normal");
        assert_eq!(&old_read.bytes()[..4], &[0, 1, 0, 0]);
        let new_read = fonts.pinned(&newer).get(key).expect("newer registration");
        assert!(Arc::ptr_eq(new_read, &second));
        assert_eq!(new_read.flags(), 2);
        assert!(fonts.live_registration(key).is_none());
    }

    #[test]
    fn pinned_fonts_keep_every_physical_face_of_one_logical_family() {
        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let bytes = include_bytes!("../../../text/text_fonts/Inter-Regular.ttf");
        let canonical = Arc::new(FontRegistration::new(
            FontKey::for_face(5, 5, 400, 0),
            bytes.to_vec(),
            0,
        ));
        let subset = Arc::new(FontRegistration::new(
            FontKey::for_face(5, 0x8000_0000, 400, 0),
            bytes.to_vec(),
            0,
        ));
        assert!(fonts.register(canonical));
        assert!(fonts.register(subset));
        let pin = registry.pin();

        let registrations = fonts.pinned(&pin).registrations();
        assert_eq!(registrations.len(), 2);
        assert_eq!(registrations[0].family_alias(), "5-400-normal");
        assert_eq!(registrations[1].family_alias(), "5-400-normal");
        assert_ne!(registrations[0].alias(), registrations[1].alias());
    }

    #[test]
    fn selected_font_snapshot_processes_one_face_per_cursor_step_and_keeps_global_fallbacks() {
        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let bytes = include_bytes!("../../../text/text_fonts/Inter-Regular.ttf");
        for registration in [
            FontRegistration::new(FontKey::for_face(5, 5, 400, 0), bytes.to_vec(), 0),
            FontRegistration::new(FontKey::for_face(5, 0x8000_0000, 400, 0), bytes.to_vec(), 0),
            FontRegistration::new(FontKey::for_face(9, 9, 400, 0), bytes.to_vec(), 1),
        ] {
            assert!(fonts.register(Arc::new(registration)));
        }
        let pin = registry.pin();
        let mut cursor = FontExportSnapshotCursor::new();
        let mut snapshot = crate::text::fonts::FontStore::with_bundled();
        let mut remaining = 16 * 1024 * 1024;
        fonts.reset_export_snapshot_touches_for_test();
        let mut previous_touches = 0usize;
        loop {
            match fonts.export_snapshot_selected_next(
                &pin,
                &[5],
                &mut cursor,
                &mut snapshot,
                &mut remaining,
            ) {
                FontExportSnapshotStep::Progress => {
                    let touches = fonts.export_snapshot_touches_for_test();
                    assert!(
                        touches - previous_touches <= 1,
                        "one continuation step decoded more than one physical face",
                    );
                    previous_touches = touches;
                }
                FontExportSnapshotStep::Done => break,
                FontExportSnapshotStep::ResourceLimit => {
                    panic!("fixture fits its candidate-work budget")
                }
                FontExportSnapshotStep::ResourceBytes => panic!("fixture fits its byte budget"),
            }
        }
        assert_eq!(previous_touches, 3);
        assert!(snapshot.uses_family("5-400-normal"));
        assert_eq!(snapshot.fallback_for(400, false), Some("9-400-normal"));
    }

    #[test]
    fn selected_font_snapshot_matches_live_fallback_across_distinct_style_ids_and_replacement() {
        fn snapshot_for(
            fonts: &FontResourceStore,
            pin: &crate::scene::versioned::ScenePin,
        ) -> crate::text::fonts::FontStore {
            let mut cursor = FontExportSnapshotCursor::new();
            let mut snapshot = crate::text::fonts::FontStore::with_bundled();
            let mut remaining = 16 * 1024 * 1024;
            loop {
                match fonts.export_snapshot_selected_next(
                    pin,
                    &[],
                    &mut cursor,
                    &mut snapshot,
                    &mut remaining,
                ) {
                    FontExportSnapshotStep::Progress => {}
                    FontExportSnapshotStep::Done => return snapshot,
                    FontExportSnapshotStep::ResourceLimit => panic!("fixture fits work budget"),
                    FontExportSnapshotStep::ResourceBytes => panic!("fixture fits byte budget"),
                }
            }
        }

        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        assert!(fonts.register(font(101, 400, 1)));
        assert!(fonts.register(font(202, 700, 1)));
        let old_pin = registry.pin();

        assert!(fonts.register(font(101, 400, 0)));
        assert!(fonts.register(font(202, 700, 0)));
        assert!(fonts.register(font(303, 400, 1)));
        assert!(fonts.register(font(404, 700, 1)));
        let new_pin = registry.pin();

        assert_eq!(fonts.fallback_for(700, false), Some("404-700-normal"));
        assert_eq!(fonts.fallback_for(500, true), Some("303-400-normal"));

        let old = snapshot_for(&fonts, &old_pin);
        assert_eq!(old.fallback_for(700, false), Some("202-700-normal"));
        assert_eq!(old.fallback_for(500, true), Some("101-400-normal"));

        let new = snapshot_for(&fonts, &new_pin);
        assert_eq!(new.fallback_for(700, false), Some("404-700-normal"));
        assert_eq!(new.fallback_for(500, true), Some("303-400-normal"));
    }

    #[test]
    fn selected_font_snapshot_rejects_stale_global_candidates_at_the_work_limit() {
        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let bytes = include_bytes!("../../../text/text_fonts/Inter-Regular.ttf");
        for family_id in 100..103 {
            let key = FontKey::new(family_id, 400, 0);
            assert!(fonts.register(Arc::new(FontRegistration::new(key, bytes.to_vec(), 1,))));
            assert!(fonts.register(Arc::new(FontRegistration::new(key, bytes.to_vec(), 0,))));
        }
        let pin = registry.pin();
        let mut cursor = FontExportSnapshotCursor::with_candidate_limit(2);
        let mut snapshot = crate::text::fonts::FontStore::with_bundled();
        let mut remaining = 16 * 1024 * 1024;

        let terminal = loop {
            match fonts.export_snapshot_selected_next(
                &pin,
                &[],
                &mut cursor,
                &mut snapshot,
                &mut remaining,
            ) {
                FontExportSnapshotStep::Progress => {}
                terminal => break terminal,
            }
        };

        assert!(matches!(terminal, FontExportSnapshotStep::ResourceLimit));
        assert_eq!(fonts.export_snapshot_touches_for_test(), 0);
    }

    #[test]
    fn selected_font_snapshot_counts_a_seen_global_candidate_as_work() {
        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let bytes = include_bytes!("../../../text/text_fonts/Inter-Regular.ttf");
        assert!(fonts.register(Arc::new(FontRegistration::new(
            FontKey::new(5, 400, 0),
            bytes.to_vec(),
            1,
        ))));
        let pin = registry.pin();
        let mut cursor = FontExportSnapshotCursor::with_candidate_limit(1);
        let mut snapshot = crate::text::fonts::FontStore::with_bundled();
        let mut remaining = 16 * 1024 * 1024;

        let terminal = loop {
            match fonts.export_snapshot_selected_next(
                &pin,
                &[5],
                &mut cursor,
                &mut snapshot,
                &mut remaining,
            ) {
                FontExportSnapshotStep::Progress => {}
                terminal => break terminal,
            }
        };

        assert!(matches!(terminal, FontExportSnapshotStep::ResourceLimit));
        assert_eq!(fonts.export_snapshot_touches_for_test(), 1);
    }

    #[test]
    fn font_creation_after_pin_and_history_cleanup_match_asset_semantics() {
        let registry = PinRegistry::new();
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let before_creation = registry.pin();
        let created = font(8, 700, 3);
        let key = created.key();
        assert!(fonts.register(created.clone()));
        assert!(fonts.pinned(&before_creation).get(key).is_none());
        assert!(Arc::ptr_eq(
            fonts.live_registration(key).expect("live registration"),
            &created,
        ));

        let stale = Arc::downgrade(&created);
        drop(created);
        let after_creation = registry.pin();
        assert!(fonts.register(font(8, 700, 0)));
        assert_eq!(fonts.history_len_for_test(), 2);
        drop(before_creation);
        assert_eq!(fonts.history_len_for_test(), 1);
        assert!(stale.upgrade().is_some());
        drop(after_creation);
        assert_eq!(fonts.history_len_for_test(), 0);
        assert!(stale.upgrade().is_none());
        assert!(!fonts.remove(FontKey::new(99, 400, 0)));
    }

    #[test]
    fn scene_assets_and_fonts_share_one_revision_domain() {
        let registry = PinRegistry::new();
        let pool = ShapesPool::with_pin_registry(registry.clone());
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let start = pool.pin();

        assets.register(2, asset(b"asset"), None);
        let after_asset = pool.pin();
        assert!(fonts.register(font(3, 600, 0)));
        let after_font = pool.pin();

        assert_eq!(after_asset.revision(), start.revision() + 1);
        assert_eq!(after_font.revision(), after_asset.revision() + 1);
        assert!(assets.pinned(&start).get(2).is_none());
        assert!(assets.pinned(&after_asset).get(2).is_some());
        assert!(fonts
            .pinned(&after_asset)
            .get(FontKey::new(3, 600, 0))
            .is_none());
        assert!(fonts
            .pinned(&after_font)
            .get(FontKey::new(3, 600, 0))
            .is_some());
        assert_eq!(fonts.pinned(&after_font).registrations().len(), 1);
    }

    #[test]
    fn rejected_font_and_unknown_removals_do_not_advance_the_shared_clock() {
        let registry = PinRegistry::new();
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        let before = registry.pin();

        let invalid = Arc::new(FontRegistration::new(
            FontKey::new(1, 400, 0),
            vec![1, 2, 3],
            0,
        ));
        assert!(!fonts.register(invalid));
        assert!(assets.remove(90).is_none());
        assert!(!fonts.remove(FontKey::new(90, 400, 0)));

        let after = registry.pin();
        assert_eq!(after.revision(), before.revision());
    }

    #[test]
    fn terminal_maintenance_releases_only_versions_not_needed_by_another_pin() {
        let registry = PinRegistry::new();
        let mut pool = ShapesPool::with_pin_registry(registry.clone());
        let mut assets = AssetStore::with_pin_registry(registry.clone());
        let mut fonts = FontResourceStore::with_pin_registry(registry.clone());
        pool.upsert(Shape {
            id: 1,
            w: 10.0,
            h: 10.0,
            ..Shape::default()
        });
        let old_asset = asset(b"old asset");
        let old_font = font(4, 400, 0);
        let old_asset_weak = Arc::downgrade(&old_asset);
        let old_font_weak = Arc::downgrade(&old_font);
        assets.register(3, old_asset.clone(), None);
        assert!(fonts.register(old_font.clone()));
        drop(old_asset);
        drop(old_font);

        let first = registry.pin();
        let second = registry.pin();
        pool.upsert(Shape {
            id: 1,
            w: 20.0,
            h: 20.0,
            ..Shape::default()
        });
        assets.register(3, asset(b"new asset"), None);
        assert!(fonts.register(font(4, 400, 1)));
        assert!(pool.retained_version_count_for_test() > 0);

        drop(first);
        pool.collect_version_history();
        assets.collect_version_history();
        fonts.collect_version_history();
        assert!(old_asset_weak.upgrade().is_some());
        assert!(old_font_weak.upgrade().is_some());
        assert!(pool.retained_version_count_for_test() > 0);

        drop(second);
        pool.collect_version_history();
        assets.collect_version_history();
        fonts.collect_version_history();
        assert!(old_asset_weak.upgrade().is_none());
        assert!(old_font_weak.upgrade().is_none());
        assert_eq!(pool.retained_version_count_for_test(), 0);
    }
}

pub(super) mod pinned_assets;
pub(super) mod pinned_fonts;
