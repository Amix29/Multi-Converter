use super::*;
use image::{GrayImage, Luma, Rgb};

fn labels(v: &[&str]) -> Vec<String> {
    v.iter().map(|&s| s.to_owned()).collect()
}

#[test]
fn paddle_uses_bgr_planes_with_zero_padding() {
    let red = RgbImage::from_pixel(1, 1, Rgb([255, 0, 0]));
    let (w, stride) = Kind::Paddle.width(&red).unwrap();
    assert_eq!((w, stride), (48, 320));
    let mut dst = vec![0.; 3 * stride * 48];
    pixels::encode(Kind::Paddle, &red, w, stride, &mut dst);
    for (plane, expected) in dst.chunks_exact(stride * 48).zip([-1., -1., 1.]) {
        for row in plane.chunks_exact(stride) {
            assert!(row[..w].iter().all(|&x| x == expected));
            assert!(row[w..].iter().all(|&x| x == 0.));
        }
    }
}

#[test]
fn widths_preserve_unpadded_length_and_guard_extremes() {
    let thin = RgbImage::new(1, 2000);
    let wide = RgbImage::new(2000, 1);
    let regular = RgbImage::new(71, 32);
    assert_eq!(Kind::Pleias.width(&regular).unwrap(), (142, 144));
    assert_eq!(Kind::Waraqa.width(&regular).unwrap(), (142, 160));
    assert_eq!(Kind::Pg.width(&regular).unwrap(), (180, 180));
    assert_eq!(Kind::Pg.width(&thin).unwrap(), (16, 16));
    assert_eq!(Kind::Pg.width(&wide).unwrap(), (2048, 2048));
    assert_eq!(Kind::Paddle.width(&wide).unwrap(), (3200, 3200));
    assert!(Kind::Pleias.width(&RgbImage::new(0, 0)).is_err());
    assert_eq!(Kind::Pg.capacity(100, 1957), 1);
    assert_eq!(Kind::Waraqa.capacity(120, 224), 1);
    assert_eq!(Kind::Paddle.capacity(320, 838), 8);
    assert_eq!(Kind::Paddle.capacity(3200, 18710), 1);
}

#[test]
fn router_adapts_to_dark_background_without_changing_letter_shapes() {
    let crop = RgbImage::from_fn(81, 32, |x, _| Rgb([if x < 12 { 255 } else { 0 }; 3]));
    let (image, w) = route_input(&crop);
    assert_eq!(w, 81);
    assert_eq!(image.len(), 32 * w);
    for line in image.chunks_exact(w) {
        assert!(line[..12].iter().all(|&x| x == 1.));
        assert!(line[12..].iter().all(|&x| x == 0.));
    }
}

#[test]
fn pg_bicubic_preserves_two_pass_rounding_at_both_scales() {
    // Checksums of the calibration resampler for two synthetic patterns.
    for (a, b, w, h, sum, moment) in [
        (11, 14, 32, 80, 320515, 436973743),
        (109, 104, 72, 80, 732643, 2119048608),
    ] {
        let gray = GrayImage::from_fn(a, b, |x, y| {
            Luma([((17 * y + 13 * x + 5 * x * y) % 256) as u8])
        });
        let values = resample::cubic(&gray, w, h, false);
        assert_eq!(values.iter().map(|&x| u64::from(x)).sum::<u64>(), sum);
        assert_eq!(
            values
                .iter()
                .enumerate()
                .map(|(i, &x)| (i as u64 + 1) * u64::from(x))
                .sum::<u64>(),
            moment
        );
    }
}

#[test]
fn area_downsample_integrates_fractional_boundaries() {
    let gray = GrayImage::from_fn(117, 97, |x, y| {
        Luma([((17 * y + 13 * x + 5 * x * y) % 256) as u8])
    });
    let values = resample::area(&gray, 77, 64);
    assert_eq!(values.iter().map(|&x| u64::from(x)).sum::<u64>(), 625088);
}

#[test]
fn ctc_keeps_spaces_across_blanks_and_merges_only_adjacent_repeats() {
    let vocab = labels(&["", "a", " "]);
    let data = [1, 1, 2, 0, 2, 1]
        .into_iter()
        .flat_map(|k| {
            let mut row = [0.; 3];
            row[k] = 1.;
            row
        })
        .collect::<Vec<_>>();
    let result = ctc::decode(Kind::Paddle, &vocab, &data).unwrap();
    assert_eq!(result.text, "a  a");
    assert_eq!(result.confidence, 1.);
}

#[test]
fn pleias_suppresses_reserved_symbols_and_uses_only_kept_timesteps() {
    let vocab = labels(&["", "", "字", "中"]);
    let data = [
        0., 0., 2., 0., 0., 0., 8., 0., 0., 4., 0., 0., 0., 0., 2., 0.,
    ];
    let res = ctc::decode(Kind::Pleias, &vocab, &data).unwrap();
    assert_eq!(res.text, "字字");
    assert!((res.confidence - 1. / (1. + 3. * (-2f32).exp())).abs() < 1e-6);
    assert!(validate_vocab(Kind::Pleias, &labels(&["", "a"])).is_err());
}

#[test]
fn waraqa_uses_the_peak_of_each_contiguous_run() {
    let data = [-1., -0.8, -1., -0.4, -1., -0.6, 0., -1., -1., -0.2];
    let res = ctc::decode(Kind::Waraqa, &labels(&["", "ب"]), &data).unwrap();
    assert_eq!(res.text, "بب");
    assert!((res.confidence - ((-0.4f32).exp() + (-0.2f32).exp()) / 2.).abs() < 1e-6);
}

#[test]
fn equal_ctc_peaks_keep_the_lowest_index_even_across_lanes() {
    let vocab = labels(&["", "a", "b", "c", "d", "e", "f", "g", "h", "i"]);
    let row = [0., 0., 0., 0., 0., 0., 0.5, 0., 0.5, 0.];
    let res = ctc::decode(Kind::Paddle, &vocab, &row).unwrap();
    assert_eq!(res.text, "f");
    let empty = ctc::decode(Kind::Paddle, &vocab, &[0.; 10]).unwrap();
    assert!(empty.text.is_empty());
    assert_eq!(empty.confidence, 0.);
    assert!(ctc::decode(Kind::Pg, &vocab, &[f32::NAN; 10]).is_err());
}

#[test]
#[ignore = "requires pinned model set, native ONNX Runtime and a local line crop"]
fn pinned_models_preserve_individual_readings_when_batched() -> Result<()> {
    let root = std::path::PathBuf::from(
        std::env::var_os("MC_ENSEMBLE_ASSETS").context("MC_ENSEMBLE_ASSETS")?,
    );
    let path = std::env::var_os("MC_ENSEMBLE_TEST_LINE").context("MC_ENSEMBLE_TEST_LINE")?;
    let crop = image::open(path)?.into_rgb8();
    let half =
        image::imageops::crop_imm(&crop, 0, 0, (crop.width() / 2).max(1), crop.height()).to_image();
    let blank = RgbImage::from_pixel(crop.width(), crop.height(), Rgb([255; 3]));
    let inputs = [&crop, &half, &blank, &crop];
    crate::models::initialize()?;
    for name in [
        "pg",
        "waraqa",
        "base",
        "world",
        "rtl",
        "small",
        "latin",
        "th",
        "arabic",
        "devanagari",
        "korean",
    ] {
        let expert = crate::models::Expert::load(&root, name)?;
        let (mut model, vocab) = (expert.model, expert.vocab);
        let batched = recognize_batch(&mut model, name, &vocab, &inputs)?;
        assert_eq!(batched.len(), inputs.len());
        for (crop, actual) in inputs.iter().zip(&batched) {
            let single = recognize(&mut model, name, &vocab, crop)?;
            assert_eq!(actual.text, single.text, "{name} text");
            assert!(
                (actual.confidence - single.confidence).abs() < 0.0001,
                "{name} confidence"
            );
        }
        eprintln!("{name} matched {} crops", inputs.len());
    }
    Ok(())
}
