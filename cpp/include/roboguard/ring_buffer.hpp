#pragma once
#include <array>
#include <atomic>
#include <cstdint>

namespace roboguard {
// Single producer and single consumer. Full queue preserves unread frames.
template <class T, std::size_t Capacity> class RingBuffer {
    static_assert(Capacity > 0 && (Capacity & (Capacity - 1)) == 0);
    static_assert(std::atomic<std::uint64_t>::is_always_lock_free);

public:
    bool push(const T& frame) noexcept {
        return write_frame([&](T& slot) noexcept { slot = frame; });
    }
    // The producer fills its reserved slot before publishing it to the reader.
    template <class Fill> bool write_frame(Fill&& fill) noexcept {
        const auto write_index = write_.load(std::memory_order_relaxed);
        if (write_index - read_.load(std::memory_order_acquire) == Capacity) {
            dropped_.fetch_add(1, std::memory_order_relaxed);
            return false;
        }
        fill(frames_[write_index % Capacity]);
        write_.store(write_index + 1, std::memory_order_release);
        return true;
    }
    bool pop(T& frame) noexcept {
        const auto read_index = read_.load(std::memory_order_relaxed);
        if (read_index == write_.load(std::memory_order_acquire)) {
            return false;
        }
        frame = frames_[read_index % Capacity];
        read_.store(read_index + 1, std::memory_order_release);
        return true;
    }
    std::uint64_t dropped() const noexcept { return dropped_.load(std::memory_order_relaxed); }

private:
    std::array<T, Capacity> frames_{};
    alignas(64) std::atomic<std::uint64_t> write_{}, dropped_{};
    alignas(64) std::atomic<std::uint64_t> read_{};
};
} // namespace roboguard
