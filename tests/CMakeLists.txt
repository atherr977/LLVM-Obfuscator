# Regression & verification tests for llvm-obfuscator (Stage 1)
find_package(Python3 COMPONENTS Interpreter)

if(Python3_FOUND)
    add_test(
        NAME engine_regression_suite
        COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/run_engine_tests.py
                --obfuscator $<TARGET_FILE:llvm-obfuscator>
    )
    set_tests_properties(engine_regression_suite PROPERTIES TIMEOUT 120)
else()
    message(STATUS "Python3 not found; skipping engine_regression_suite CTest target")
endif()
