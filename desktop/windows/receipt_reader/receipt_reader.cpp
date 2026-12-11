#include "receipt_reader.h"

#include <algorithm>
#include <cmath>

#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Globalization.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Storage.Streams.h>

namespace imaging = winrt::Windows::Graphics::Imaging;
namespace ocr = winrt::Windows::Media::Ocr;
namespace streams = winrt::Windows::Storage::Streams;

namespace {

struct Word {
  std::wstring text;
  double x, cy, h;
};

// Windows reads a receipt's labels and its amounts as separate blocks ("TOTAL" far from
// "8.63"). Rebuild printed lines from where each word sits: words whose vertical centres are
// within half a typical word height share a line, then each line is read left to right.
std::vector<std::string> PrintedLines(const ocr::OcrResult& result) {
  std::vector<Word> words;
  for (auto const& line : result.Lines()) {
    for (auto const& w : line.Words()) {
      auto r = w.BoundingRect();
      words.push_back({std::wstring(w.Text()), r.X, r.Y + r.Height / 2.0, r.Height});
    }
  }
  std::vector<std::string> out;
  if (words.empty()) return out;
  std::vector<double> heights;
  for (auto const& w : words) heights.push_back(w.h);
  std::nth_element(heights.begin(), heights.begin() + heights.size() / 2, heights.end());
  const double tolerance = heights[heights.size() / 2] * 0.5;

  std::sort(words.begin(), words.end(), [](const Word& a, const Word& b) { return a.cy < b.cy; });
  std::vector<std::vector<Word>> rows;
  double row_cy = 0;
  for (auto& w : words) {
    if (!rows.empty() && std::abs(row_cy - w.cy) <= tolerance) {
      auto& row = rows.back();
      row.push_back(w);
      row_cy += (w.cy - row_cy) / row.size();  // running mean of the row's centres
    } else {
      rows.push_back({w});
      row_cy = w.cy;
    }
  }
  for (auto& row : rows) {
    std::sort(row.begin(), row.end(), [](const Word& a, const Word& b) { return a.x < b.x; });
    std::wstring text;
    for (auto const& w : row) {
      if (!text.empty()) text += L' ';
      text += w.text;
    }
    out.push_back(winrt::to_string(text));
  }
  return out;
}

}  // namespace

bool ReadReceiptText(const uint8_t* data, size_t size, std::vector<std::string>* lines,
                     std::string* error) noexcept {
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);

    streams::InMemoryRandomAccessStream stream;
    streams::DataWriter writer(stream);
    writer.WriteBytes(winrt::array_view<const uint8_t>(data, data + size));
    writer.StoreAsync().get();
    writer.DetachStream();
    stream.Seek(0);

    auto decoder = imaging::BitmapDecoder::CreateAsync(stream).get();
    // The reader refuses images bigger than its limit: shrink large photos to fit.
    imaging::BitmapTransform transform;
    const uint32_t limit = ocr::OcrEngine::MaxImageDimension();
    const uint32_t w = decoder.OrientedPixelWidth(), h = decoder.OrientedPixelHeight();
    const uint32_t longest = (std::max)(w, h);
    if (longest > limit) {
      const double s = static_cast<double>(limit) / longest;
      // The transform scales before rotating, so it takes the stored (unrotated) size.
      transform.ScaledWidth(static_cast<uint32_t>(decoder.PixelWidth() * s));
      transform.ScaledHeight(static_cast<uint32_t>(decoder.PixelHeight() * s));
      transform.InterpolationMode(imaging::BitmapInterpolationMode::Fant);
    }
    auto bitmap = decoder
                      .GetSoftwareBitmapAsync(imaging::BitmapPixelFormat::Bgra8,
                                              imaging::BitmapAlphaMode::Premultiplied, transform,
                                              imaging::ExifOrientationMode::RespectExifOrientation,
                                              imaging::ColorManagementMode::DoNotColorManage)
                      .get();

    auto engine = ocr::OcrEngine::TryCreateFromUserProfileLanguages();
    if (!engine) engine = ocr::OcrEngine::TryCreateFromLanguage(winrt::Windows::Globalization::Language(L"en-US"));
    if (!engine) {
      *error = "No text reader language is installed in Windows";
      winrt::uninit_apartment();
      return false;
    }
    auto result = engine.RecognizeAsync(bitmap).get();
    *lines = PrintedLines(result);
    winrt::uninit_apartment();
    return true;
  } catch (winrt::hresult_error const& e) {
    *error = winrt::to_string(e.message());
  } catch (...) {
    *error = "The image could not be read";
  }
  return false;
}
