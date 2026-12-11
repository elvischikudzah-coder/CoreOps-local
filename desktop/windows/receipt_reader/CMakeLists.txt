# Receipt preview reader (Windows.Media.Ocr through C++/WinRT). Kept apart from the runner
# because C++/WinRT needs C++ exceptions, which the runner's standard settings turn off.
add_library(receipt_reader STATIC "receipt_reader.cpp")
target_compile_features(receipt_reader PUBLIC cxx_std_17)
target_compile_options(receipt_reader PRIVATE /EHsc /permissive- /bigobj /W3)
target_compile_definitions(receipt_reader PRIVATE "NOMINMAX" "WIN32_LEAN_AND_MEAN")
target_include_directories(receipt_reader PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
target_link_libraries(receipt_reader PUBLIC "windowsapp.lib")
