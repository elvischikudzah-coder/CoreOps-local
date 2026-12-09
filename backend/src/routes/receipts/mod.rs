//! Receipts: the scanner's HTTP side and background queue (`ocr`), the reader that turns
//! Tesseract output into receipts (`reader`), and Finance's review of them (`review`).

/// Per-field evidence (engine, confidence, box, status) and the OCR worker client.
pub mod fields;
pub mod worker;
pub mod ocr;
pub mod reader;
pub mod review;

/// The Vantora app's own reading of a photo, merged with the server's.
pub mod phone;
