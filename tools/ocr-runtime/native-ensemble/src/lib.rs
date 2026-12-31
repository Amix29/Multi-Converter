use image::RgbImage;
#[derive(Clone, Debug)]
pub struct Line {
    pub crop: RgbImage,
    pub points: [[f32; 2]; 4],
}
#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Reading {
    pub text: String,
    pub confidence: f32,
}
pub mod detector;
pub mod fusion;
pub mod layout;
pub mod models;
pub mod pipeline;
pub mod recognize;
mod route;

mod cascade;
pub mod indic;
mod orientation;
