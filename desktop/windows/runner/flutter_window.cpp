#include "flutter_window.h"

#include <flutter/standard_method_codec.h>

#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "flutter/generated_plugin_registrant.h"
#include "receipt_reader.h"

namespace {

// Posted to the window when a receipt read finishes; lparam is the OcrJob.
constexpr UINT kReceiptReadDone = WM_APP + 0x51;

struct OcrJob {
  std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result;
  std::vector<uint8_t> image;
  bool ok = false;
  std::vector<std::string> lines;
  std::string error;
};

}  // namespace

FlutterWindow::FlutterWindow(const flutter::DartProject& project)
    : project_(project) {}

FlutterWindow::~FlutterWindow() {}

bool FlutterWindow::OnCreate() {
  if (!Win32Window::OnCreate()) {
    return false;
  }

  RECT frame = GetClientArea();

  // The size here must match the window dimensions to avoid unnecessary surface
  // creation / destruction in the startup path.
  flutter_controller_ = std::make_unique<flutter::FlutterViewController>(
      frame.right - frame.left, frame.bottom - frame.top, project_);
  // Ensure that basic setup of the controller was successful.
  if (!flutter_controller_->engine() || !flutter_controller_->view()) {
    return false;
  }
  RegisterPlugins(flutter_controller_->engine());

  receipt_reader_ = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      flutter_controller_->engine()->messenger(), "vantora/receipt_reader",
      &flutter::StandardMethodCodec::GetInstance());
  receipt_reader_->SetMethodCallHandler([this](const auto& call, auto result) {
    if (call.method_name() != "read") {
      result->NotImplemented();
      return;
    }
    const auto* bytes = call.arguments() ? std::get_if<std::vector<uint8_t>>(call.arguments()) : nullptr;
    if (!bytes || bytes->empty()) {
      result->Error("bad_args", "Expected the image bytes");
      return;
    }
    auto* job = new OcrJob{std::move(result), *bytes};
    HWND window = GetHandle();
    std::thread([job, window]() {
      job->ok = ReadReceiptText(job->image.data(), job->image.size(), &job->lines, &job->error);
      job->image.clear();
      if (!PostMessage(window, kReceiptReadDone, 0, reinterpret_cast<LPARAM>(job))) delete job;
    }).detach();
  });
  SetChildContent(flutter_controller_->view()->GetNativeWindow());

  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();

  return true;
}

void FlutterWindow::OnDestroy() {
  receipt_reader_ = nullptr;
  if (flutter_controller_) {
    flutter_controller_ = nullptr;
  }

  Win32Window::OnDestroy();
}

LRESULT
FlutterWindow::MessageHandler(HWND hwnd, UINT const message,
                              WPARAM const wparam,
                              LPARAM const lparam) noexcept {
  if (message == kReceiptReadDone) {
    std::unique_ptr<OcrJob> job(reinterpret_cast<OcrJob*>(lparam));
    if (job->ok) {
      flutter::EncodableList lines;
      for (auto& line : job->lines) lines.emplace_back(std::move(line));
      job->result->Success(flutter::EncodableValue(std::move(lines)));
    } else {
      job->result->Error("unreadable", job->error);
    }
    return 0;
  }

  // Give Flutter, including plugins, an opportunity to handle window messages.
  if (flutter_controller_) {
    std::optional<LRESULT> result =
        flutter_controller_->HandleTopLevelWindowProc(hwnd, message, wparam,
                                                      lparam);
    if (result) {
      return *result;
    }
  }

  switch (message) {
    case WM_FONTCHANGE:
      flutter_controller_->engine()->ReloadSystemFonts();
      break;
  }

  return Win32Window::MessageHandler(hwnd, message, wparam, lparam);
}
