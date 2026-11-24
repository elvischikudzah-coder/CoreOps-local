//! Receipts: the scanner's HTTP side and background queue (`ocr`), the reader that turns
//! Tesseract output into receipts (`reader`), and Finance's review of them (`review`).

pub mod ocr;
pub mod reader;
pub mod review;

/// The CoreOps app's own reading of a photo, merged with the server's.
pub mod phone;
