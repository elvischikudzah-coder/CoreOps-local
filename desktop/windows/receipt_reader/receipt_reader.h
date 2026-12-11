// Reads the text on a receipt photo with the text reader built into Windows
// (Windows.Media.Ocr). Used only for the instant preview while the server reads the
// receipt properly; the server's result is the one that counts.
#ifndef RECEIPT_READER_H_
#define RECEIPT_READER_H_

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

// Fills |lines| with the text lines found in the image (JPEG, PNG, BMP, TIFF, ...), top to
// bottom, as UTF-8. Returns false with a reason in |error| when the image can't be read.
// Blocks until done: call it on a worker thread, never the window's thread.
bool ReadReceiptText(const uint8_t* data, size_t size, std::vector<std::string>* lines,
                     std::string* error) noexcept;

#endif  // RECEIPT_READER_H_
