#include <cstdlib>
#include <new>

namespace {
thread_local bool counting = false;
thread_local std::size_t cpp_calls{}, c_calls{};
void record_c() noexcept {
    if (counting) {
        ++c_calls;
    }
}
void record_new() noexcept {
    if (counting) {
        ++cpp_calls;
    }
}

void* allocate(std::size_t n) {
    record_new();
    if (auto* p = std::malloc(n ? n : 1)) {
        return p;
    }
    throw std::bad_alloc{};
}
void* allocate_aligned(std::size_t n, std::align_val_t alignment) {
    record_new();
    void* p = nullptr;
    if (posix_memalign(&p, static_cast<std::size_t>(alignment), n ? n : 1) == 0) {
        return p;
    }
    throw std::bad_alloc{};
}
} // namespace
extern "C" {
void* __real_malloc(std::size_t);
void* __real_calloc(std::size_t, std::size_t);
void* __real_realloc(void*, std::size_t);
void* __real_aligned_alloc(std::size_t, std::size_t);
int __real_posix_memalign(void**, std::size_t, std::size_t);
void* __wrap_malloc(std::size_t n) {
    record_c();
    return __real_malloc(n);
}
void* __wrap_calloc(std::size_t n, std::size_t s) {
    record_c();
    return __real_calloc(n, s);
}
void* __wrap_realloc(void* p, std::size_t n) {
    record_c();
    return __real_realloc(p, n);
}
void* __wrap_aligned_alloc(std::size_t a, std::size_t n) {
    record_c();
    return __real_aligned_alloc(a, n);
}
int __wrap_posix_memalign(void** p, std::size_t a, std::size_t n) {
    record_c();
    return __real_posix_memalign(p, a, n);
}
}
void* operator new(std::size_t n) {
    return allocate(n);
}
void* operator new[](std::size_t n) {
    return allocate(n);
}
void* operator new(std::size_t n, std::align_val_t a) {
    return allocate_aligned(n, a);
}
void* operator new[](std::size_t n, std::align_val_t a) {
    return allocate_aligned(n, a);
}
void operator delete(void* p) noexcept {
    std::free(p);
}
void operator delete[](void* p) noexcept {
    std::free(p);
}
void operator delete(void* p, std::size_t) noexcept {
    std::free(p);
}
void operator delete[](void* p, std::size_t) noexcept {
    std::free(p);
}
void operator delete(void* p, std::align_val_t) noexcept {
    std::free(p);
}
void operator delete[](void* p, std::align_val_t) noexcept {
    std::free(p);
}
void operator delete(void* p, std::size_t, std::align_val_t) noexcept {
    std::free(p);
}
void operator delete[](void* p, std::size_t, std::align_val_t) noexcept {
    std::free(p);
}

namespace independent {
void start_count() noexcept {
    cpp_calls = c_calls = 0;
    counting = true;
}
std::size_t stop_count() noexcept {
    counting = false;
    return cpp_calls + c_calls;
}
} // namespace independent
