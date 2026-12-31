cmake_minimum_required(VERSION 3.20)
project(RoboGuard VERSION 1.0.0 LANGUAGES CXX)

include(GNUInstallDirs)
include(CMakePackageConfigHelpers)

# Keep this target self-contained when embedded with FetchContent.
add_library(roboguard_core STATIC
    cpp/src/types.cpp
    cpp/src/watchdog.cpp
    cpp/src/fsm.cpp
    cpp/src/safety_filter.cpp
    cpp/src/hocbf_qp.cpp
    cpp/src/guardrail_pipeline.cpp)
add_library(RoboGuard::core ALIAS roboguard_core)
set_target_properties(roboguard_core PROPERTIES
    OUTPUT_NAME roboguard EXPORT_NAME core
    POSITION_INDEPENDENT_CODE ON CXX_EXTENSIONS OFF)
target_compile_features(roboguard_core PUBLIC cxx_std_20)
target_include_directories(roboguard_core PUBLIC
    "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/cpp/include>"
    "$<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>")
if(MSVC)
    target_compile_options(roboguard_core PRIVATE /W4 /fp:strict)
elseif(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(roboguard_core PRIVATE -Wall -Wextra -Wpedantic -ffp-contract=off)
endif()

if(CMAKE_SOURCE_DIR STREQUAL PROJECT_SOURCE_DIR)
    set(package_dir "${CMAKE_INSTALL_LIBDIR}/cmake/RoboGuard")
    install(TARGETS roboguard_core EXPORT RoboGuardTargets
        ARCHIVE DESTINATION "${CMAKE_INSTALL_LIBDIR}")
    install(DIRECTORY cpp/include/ DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}")
    install(EXPORT RoboGuardTargets NAMESPACE RoboGuard:: DESTINATION "${package_dir}")
    configure_package_config_file(cmake/RoboGuardConfig.cmake.in
        "${CMAKE_CURRENT_BINARY_DIR}/RoboGuardConfig.cmake"
        INSTALL_DESTINATION "${package_dir}")
    write_basic_package_version_file(
        "${CMAKE_CURRENT_BINARY_DIR}/RoboGuardConfigVersion.cmake"
        COMPATIBILITY SameMajorVersion)
    install(FILES "${CMAKE_CURRENT_BINARY_DIR}/RoboGuardConfig.cmake"
        "${CMAKE_CURRENT_BINARY_DIR}/RoboGuardConfigVersion.cmake"
        DESTINATION "${package_dir}")
    install(FILES LICENSE DESTINATION "${CMAKE_INSTALL_DATADIR}/licenses/RoboGuard")

    option(ROBOGUARD_BUILD_BENCHMARKS "Build the standalone step() benchmark" OFF)
    if(ROBOGUARD_BUILD_BENCHMARKS)
        add_executable(roboguard_bench cpp/bench/bench.cpp)
        target_link_libraries(roboguard_bench PRIVATE RoboGuard::core)
    endif()

    option(BUILD_TESTING "Build RoboGuard regression and allocation tests" OFF)
    include(CTest)
    if(BUILD_TESTING)
        add_subdirectory(cpp/tests)
    endif()
endif()
