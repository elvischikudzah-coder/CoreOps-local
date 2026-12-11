#include "receipt_reader.h"

#include <algorithm>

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
    for (auto const& line : result.Lines()) lines->push_back(winrt::to_string(line.Text()));
    winrt::uninit_apartment();
    return true;
  } catch (winrt::hresult_error const& e) {
    *error = winrt::to_string(e.message());
  } catch (...) {
    *error = "The image could not be read";
  }
  return false;
}
